// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "./BaseJobEscrow.sol";

/// A one-use starter deployment. It has no first-batch entry point.
abstract contract BaseSingleBuyerPilotCore is BaseJobEscrowCore {
    bytes32 public constant PILOT_ORDER_TYPE = keccak256(
        "PilotOrder(address buyer,address seller,uint96 stake,bytes32 terms,uint64 deadline,uint64 quoteSequence,bytes32 nonce)"
    );

    address public immutable pilotBuyer;
    bool public pilotUsed;

    struct PilotOrder {
        address seller;
        bytes32 terms;
        uint64 deadline;
        uint64 sequence;
        bytes32 nonce;
    }

    constructor(
        address owner,
        address beneficiary,
        address verifier_,
        address quoteIssuer,
        address buyer,
        uint256 requiredChainId,
        address usdc,
        RailPricing memory pricing
    )
        BaseJobEscrowCore(
            owner, beneficiary, verifier_, quoteIssuer, pricing.minimumStake, pricing.minimumStake,
            requiredChainId, usdc, pricing
        )
    {
        require(
            buyer != address(0) && buyer != owner && buyer != beneficiary && buyer != verifier_
                && buyer != quoteIssuer,
            "independent pilot buyer"
        );
        pilotBuyer = buyer;
    }

    function checkAdmission(address buyer, uint96 stake) public view override returns (bytes32, uint256, uint256) {
        if (buyer != pilotBuyer) return ("pilot_buyer_required", 0, stake);
        if (pilotUsed) return ("pilot_already_used", 0, stake);
        return super.checkAdmission(buyer, stake);
    }

    function fund(bytes32, address, uint96, bytes32, uint64) external pure override returns (bytes32) {
        revert("signed pilot order required");
    }

    function pilotJobId(PilotOrder calldata order) public view returns (bytes32) {
        return keccak256(
            abi.encode(
                PILOT_ORDER_TYPE, pilotBuyer, order.seller, uint96(MINIMUM_STAKE), order.terms, order.deadline,
                order.sequence, order.nonce
            )
        );
    }

    /// A relayer may submit the buyer's consent and the escrow-only USDC authorization in one transaction.
    function fundPilot(PilotOrder calldata order, bytes calldata consent, DepositAuthorization calldata deposit)
        external
        returns (bytes32 job)
    {
        _requireRunning(Lane.Queue);
        require(order.seller != address(0) && order.seller != verifier && order.seller != pilotBuyer, "counterparties");
        require(
            order.terms != 0 && order.nonce != 0 && order.deadline > block.timestamp && order.deadline <= costExpires
                && order.sequence == quoteSequence,
            "job terms"
        );
        job = pilotJobId(order);
        _signed(job, consent, pilotBuyer);
        uint96 stake = uint96(MINIMUM_STAKE);
        _admit(job, pilotBuyer, stake);
        pilotUsed = true;
        orders[job] = Order(order.seller, order.terms, order.deadline);
        _receiveJobStake(pilotBuyer, stake, order.deadline, job, deposit);
        emit Funded(job, pilotBuyer, order.seller, stake, order.terms, order.deadline);
    }
}

/// One-use starter fixed to Circle USDC on Base mainnet.
contract BaseSingleBuyerPilot is BaseSingleBuyerPilotCore {
    address public constant USDC = BASE_USDC;

    constructor(address owner, address beneficiary, address verifier_, address quoteIssuer, address buyer)
        BaseSingleBuyerPilotCore(owner, beneficiary, verifier_, quoteIssuer, buyer, 8453, USDC, defaultRailPricing())
    {}
}
