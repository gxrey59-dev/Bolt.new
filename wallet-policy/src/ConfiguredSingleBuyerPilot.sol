// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {BaseSingleBuyerPilotCore} from "./BaseSingleBuyerPilot.sol";
import {RailPricing} from "./RailWalletPolicy.sol";

interface IUsdcDecimals {
    function decimals() external view returns (uint8);
}

/// Same single-job rail on each supported network, bound to immutable deployment terms.
/// Deployment tooling must use the canonical USDC contract for the intended network.
contract ConfiguredSingleBuyerPilot is BaseSingleBuyerPilotCore {
    address public immutable USDC;

    constructor(
        address owner,
        address beneficiary,
        address verifier_,
        address quoteIssuer,
        address buyer,
        uint256 requiredChainId,
        address usdc,
        uint96 minimumStake,
        uint16 feeBps,
        uint96 feeFloor
    )
        BaseSingleBuyerPilotCore(
            owner,
            beneficiary,
            verifier_,
            quoteIssuer,
            buyer,
            requiredChainId,
            usdc,
            RailPricing(minimumStake, feeBps, feeFloor)
        )
    {
        require(IUsdcDecimals(usdc).decimals() == 6, "USDC decimals");
        require(verifier_ != quoteIssuer, "independent provider");
        require(feeBps != 0 || feeFloor != 0, "fee required");
        USDC = usdc;
    }
}
