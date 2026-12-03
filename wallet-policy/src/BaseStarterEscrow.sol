// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "./BaseCohortEscrow.sol";

/// Base launch profile: one minimum-size job per buyer per rolling day.
contract BaseStarterEscrow is BaseCohortEscrow {
    constructor(address owner, address beneficiary, address verifier_, address quoteIssuer)
        BaseCohortEscrow(owner, beneficiary, verifier_, quoteIssuer, RAIL_DEFAULT_MINIMUM_STAKE, RAIL_DEFAULT_MINIMUM_STAKE)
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
}
