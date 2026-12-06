// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;
import "./RailWalletPolicy.sol";

interface IPullUSDC is IBaseUSDC {
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
}

interface IReceiveUSDC {
    function receiveWithAuthorization(
        address from,
        address to,
        uint256 value,
        uint256 validAfter,
        uint256 validBefore,
        bytes32 nonce,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external;
}

address constant BASE_USDC = 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913;

/// Shared buyer-funded escrow. Amounts are in the configured native USDC token’s six-decimal units.
abstract contract BaseJobEscrowCore is RailWalletPolicy {
    // SHA-256 of wallet-policy/quotes/provider-proposal.json, including its final newline.
    bytes32 public constant COST_TERMS_HASH = 0x3513a11d5c2fd36e6707d470eb805ddcd3d302d997444eb379edb833f86b7bea;
    uint96 public constant MAX_COMPONENT_COST = 1000;
    address public immutable verifier;
    address public immutable costProvider;
    address public immutable treasury;
    mapping(Lane => bool) public laneHeld;

    struct DepositAuthorization {
        uint256 validAfter;
        uint256 validBefore;
        uint8 v;
        bytes32 r;
        bytes32 s;
    }

    struct Order {
        address seller;
        bytes32 terms;
        uint64 deadline;
    }
    mapping(bytes32 => Order) public orders;
    bytes32 public immutable domain;
    bytes32 private constant QUOTE = keccak256(
        "CostQuote(uint96 execution,uint96 verification,uint96 network,uint96 refund,uint64 expiry,bytes32 evidence,uint64 sequence)"
    );
    bytes32 private constant REPORT = keccak256(
        "Report(bytes32 job,address buyer,address seller,uint96 stake,bytes32 terms,bool passed,bytes32 executionHash)"
    );
    uint64 public quoteSequence;
    event LaneHeld(Lane indexed lane, bool held);
    event Funded(
        bytes32 indexed job, address indexed buyer, address indexed seller, uint96 stake, bytes32 terms, uint64 deadline
    );
    event Closed(
        bytes32 indexed job, bool passed, uint96 stake, uint256 feeAtomic, bytes32 executionHash, bytes signature
    );

    constructor(
        address owner,
        address beneficiary,
        address independentVerifier,
        address quoteIssuer,
        uint96 maximum,
        uint96 daily,
        uint256 requiredChainId,
        address usdc,
        RailPricing memory pricing
    ) RailWalletPolicy(IBaseUSDC(usdc), owner, beneficiary, maximum, daily, pricing) {
        require(
            block.chainid == requiredChainId && independentVerifier != address(0) && quoteIssuer != address(0),
            "configuration"
        );
        require(independentVerifier != owner && independentVerifier != beneficiary, "independent verifier");
        require(quoteIssuer != owner && quoteIssuer != beneficiary, "external cost provider");
        verifier = independentVerifier;
        costProvider = quoteIssuer;
        treasury = beneficiary;
        domain = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("RISE Job Escrow"),
                keccak256("1"),
                block.chainid,
                address(this)
            )
        );
    }

    function holdLane(Lane lane, bool held) external {
        require(msg.sender == controller, "controller");
        laneHeld[lane] = held;
        emit LaneHeld(lane, held);
    }

    function _requireRunning(Lane lane) internal view override {
        super._requireRunning(lane);
        if (laneHeld[lane]) revert Halted(lane);
    }

    function checkAdmission(address buyer, uint96 stake) public view virtual override returns (bytes32, uint256, uint256) {
        if (laneHeld[Lane.Intake] || laneHeld[Lane.Queue]) return ("paused", 0, stake);
        return super.checkAdmission(buyer, stake);
    }

    function _signed(bytes32 payload, bytes calldata signature, address signer) internal view {
        require(signature.length == 65, "signature length");
        bytes32 r;
        bytes32 s;
        uint8 v;
        assembly {
            r := calldataload(signature.offset)
            s := calldataload(add(signature.offset, 32))
            v := byte(0, calldataload(add(signature.offset, 64)))
        }
        require(
            uint256(s) <= 0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0 && (v == 27 || v == 28),
            "signature"
        );
        require(ecrecover(keccak256(abi.encodePacked(hex"1901", domain, payload)), v, r, s) == signer, "wrong signer");
    }

    function setCostBound(uint96, uint64, bytes32) external pure override {
        revert("signed quote required");
    }

    function submitCostQuote(
        uint96 execution,
        uint96 verification,
        uint96 network,
        uint96 refund,
        uint64 expiry,
        bytes32 evidence,
        uint64 sequence,
        bytes calldata signature
    ) external {
        require(
            expiry > block.timestamp && expiry <= block.timestamp + 1 days && sequence > quoteSequence,
            "invalid quote"
        );
        require(evidence == COST_TERMS_HASH, "unknown cost terms");
        require(
            execution <= MAX_COMPONENT_COST && verification <= MAX_COMPONENT_COST
                && network <= MAX_COMPONENT_COST && refund <= MAX_COMPONENT_COST, "cost exceeds agreement"
        );
        _signed(
            keccak256(abi.encode(QUOTE, execution, verification, network, refund, expiry, evidence, sequence)),
            signature,
            costProvider
        );
        quoteSequence = sequence;
        costBound = uint256(execution) + verification + network + refund;
        costExpires = expiry;
        costEvidence = evidence;
        emit CostBoundSet(costBound, expiry, evidence);
    }

    function fund(bytes32 nonce, address seller, uint96 stake, bytes32 terms, uint64 deadline)
        external
        virtual
        returns (bytes32 job)
    {
        _requireRunning(Lane.Queue);
        require(
            seller != address(0) && seller != msg.sender && seller != verifier && msg.sender != verifier,
            "counterparties"
        );
        require(terms != 0 && deadline > block.timestamp && deadline <= costExpires, "job terms");
        job = keccak256(abi.encode(msg.sender, nonce, terms, seller, stake, deadline));
        _admit(job, msg.sender, stake);
        orders[job] = Order(seller, terms, deadline);
        require(IPullUSDC(address(asset)).transferFrom(msg.sender, address(this), stake), "funding failed");
        emit Funded(job, msg.sender, seller, stake, terms, deadline);
    }

    function _receiveJobStake(address buyer, uint96 stake, uint64 deadline, bytes32 job, DepositAuthorization calldata deposit)
        internal
    {
        require(
            deposit.validAfter < block.timestamp && deposit.validBefore > block.timestamp
                && deposit.validBefore <= deadline,
            "deposit window"
        );
        IReceiveUSDC(address(asset)).receiveWithAuthorization(
            buyer, address(this), stake, deposit.validAfter, deposit.validBefore, job, deposit.v, deposit.r, deposit.s
        );
    }

    function settle(bytes32 job, bool passed, bytes32 executionHash, bytes calldata signature) external {
        _verifyReport(job, passed, executionHash, signature);
        _close(job, passed, executionHash, signature);
    }

    function _verifyReport(bytes32 job, bool passed, bytes32 executionHash, bytes calldata signature) internal view {
        Exposure memory exposure = jobs[job];
        Order memory order = orders[job];
        require(exposure.stake != 0 && block.timestamp <= order.deadline && executionHash != 0, "no live job");
        _signed(
            keccak256(
                abi.encode(
                    REPORT, job, exposure.buyer, order.seller, exposure.stake, order.terms, passed, executionHash
                )
            ),
            signature,
            verifier
        );
    }

    function refundExpired(bytes32 job) external {
        Order memory order = orders[job];
        require(order.deadline != 0 && block.timestamp > order.deadline, "not expired");
        _close(job, false, 0, "");
    }

    function _close(bytes32 job, bool passed, bytes32 executionHash, bytes memory signature) internal virtual {
        _requireRunning(Lane.Payout);
        Exposure memory exposure = jobs[job];
        _finish(job, passed);
        _disburse(job, exposure, passed, executionHash, signature);
    }

    function _disburse(
        bytes32 job,
        Exposure memory exposure,
        bool passed,
        bytes32 executionHash,
        bytes memory signature
    ) internal {
        Order memory order = orders[job];
        delete orders[job];
        uint256 charge = passed ? fee(exposure.stake) : 0;
        if (charge != 0) require(asset.transfer(treasury, charge), "fee transfer");
        require(asset.transfer(passed ? order.seller : exposure.buyer, exposure.stake - charge), "principal transfer");
        emit Closed(job, passed, exposure.stake, charge, executionHash, signature);
    }
}

/// Buyer-funded escrow fixed to Circle USDC on Base mainnet.
contract BaseJobEscrow is BaseJobEscrowCore {
    address public constant USDC = BASE_USDC;

    constructor(
        address owner,
        address beneficiary,
        address independentVerifier,
        address quoteIssuer,
        uint96 maximum,
        uint96 daily
    ) BaseJobEscrowCore(
        owner, beneficiary, independentVerifier, quoteIssuer, maximum, daily, 8453, USDC, defaultRailPricing()
    ) {}
}
