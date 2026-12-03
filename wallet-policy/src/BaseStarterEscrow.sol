// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "./BaseCohortEscrow.sol";

/// Base launch profile: one minimum-size job per buyer per rolling day.
contract BaseStarterEscrow is BaseCohortEscrow {
    constructor(address owner, address beneficiary, address verifier_, address quoteIssuer)
        BaseCohortEscrow(owner, beneficiary, verifier_, quoteIssuer, uint96(MINIMUM_STAKE), uint96(MINIMUM_STAKE))
    {}
}
