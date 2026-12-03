// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "./BaseCohortEscrow.sol";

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

/// Base launch profile: one minimum-size job per buyer per rolling day.
contract BaseStarterEscrow is BaseCohortEscrow {
    struct DepositAuthorization {
        uint256 validAfter;
        uint256 validBefore;
        uint8 v;
        bytes32 r;
        bytes32 s;
    }

    constructor(address owner, address beneficiary, address verifier_, address quoteIssuer)
        BaseCohortEscrow(owner, beneficiary, verifier_, quoteIssuer, uint96(MINIMUM_STAKE), uint96(MINIMUM_STAKE))
    {}

    /// The RISE x402 adapter supplies an escrow-only USDC signature for each job, in addition to batch consent.
    /// Any relayer can submit. USDC requires the escrow itself to receive the transfer.
    function fundFirstBatchWithAuthorization(
        FirstBatch calldata batch,
        bytes[5] calldata consents,
        bytes32 evidence,
        bytes calldata eligibility,
        DepositAuthorization[5] calldata deposits
    ) external returns (bytes32 batchId) {
        batchId = _openFirstBatch(batch, evidence, eligibility);
        for (uint256 i = 0; i < 5; ++i) {
            bytes32 job = _reserveFirstMember(batch, batchId, i, consents[i]);
            _receiveJobStake(batch.orders[i].buyer, batch.stake, batch.deadline, job, deposits[i]);
            _emitFirstFunding(batch, i, job);
        }
        emit BatchFunded(batchId, evidence);
    }

    function _receiveJobStake(address buyer, uint96 stake, uint64 deadline, bytes32 job, DepositAuthorization calldata deposit)
        private
    {
        require(
            deposit.validAfter < block.timestamp && deposit.validBefore > block.timestamp
                && deposit.validBefore <= deadline,
            "deposit window"
        );
        IReceiveUSDC(USDC).receiveWithAuthorization(
            buyer, address(this), stake, deposit.validAfter, deposit.validBefore, job, deposit.v, deposit.r, deposit.s
        );
    }
}
