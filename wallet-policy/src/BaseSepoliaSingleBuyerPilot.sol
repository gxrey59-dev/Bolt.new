// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {BaseSingleBuyerPilotCore} from "./BaseSingleBuyerPilot.sol";
import {defaultRailPricing} from "./RailWalletPolicy.sol";

/// One-use starter fixed to Circle test USDC on Base Sepolia. Cannot deploy on mainnet.
contract BaseSepoliaSingleBuyerPilot is BaseSingleBuyerPilotCore {
    address public constant USDC = 0x036CbD53842c5426634e7929541eC2318f3dCF7e;

    constructor(address owner, address beneficiary, address verifier_, address quoteIssuer, address buyer)
        BaseSingleBuyerPilotCore(owner, beneficiary, verifier_, quoteIssuer, buyer, 84532, USDC, defaultRailPricing())
    {}
}
