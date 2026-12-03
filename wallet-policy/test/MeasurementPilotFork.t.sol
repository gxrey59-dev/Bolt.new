// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ConfiguredSingleBuyerPilot} from "../src/ConfiguredSingleBuyerPilot.sol";

interface MeasurementForkVm {
    function envOr(string calldata name, string calldata defaultValue) external returns (string memory);
    function createSelectFork(string calldata url) external returns (uint256);
    function skip(bool skipTest) external;
}

interface LiveUsdcProbe {
    function decimals() external view returns (uint8);
    function balanceOf(address account) external view returns (uint256);
    function DOMAIN_SEPARATOR() external view returns (bytes32);
}

/// RPC-backed state tests only. No broadcasting or access to operator credentials.
contract MeasurementPilotForkTest {
    MeasurementForkVm private constant vm =
        MeasurementForkVm(address(uint160(uint256(keccak256("hevm cheat code")))));
    address private constant BASE_USDC = 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913;
    address private constant SEPOLIA_USDC = 0x036CbD53842c5426634e7929541eC2318f3dCF7e;
    address private constant OWNER = address(0xcf00);
    address private constant TREASURY = address(0xcf01);
    address private constant VERIFIER = address(0xcf02);
    address private constant ISSUER = address(0xcf03);
    address private constant BUYER = address(0xcf04);
    uint96 private constant STAKE = 440_000;
    uint96 private constant FLOOR = 20_000;

    event log_named_uint(string key, uint256 value);
    event log_named_address(string key, address value);

    function testForkBaseMainnetNativeUsdcAndMeasurementTerms() external {
        _checkFork("RISE_MEASUREMENT_BASE_FORK_RPC", 8453, BASE_USDC);
    }

    function testForkBaseSepoliaNativeUsdcAndMeasurementTerms() external {
        _checkFork("RISE_MEASUREMENT_SEPOLIA_FORK_RPC", 84532, SEPOLIA_USDC);
    }

    function _checkFork(string memory variable, uint256 chain, address usdc) private {
        string memory rpc = vm.envOr(variable, string(""));
        if (bytes(rpc).length == 0) {
            vm.skip(true);
            return;
        }
        vm.createSelectFork(rpc);
        require(block.chainid == chain, "wrong live chain");
        require(usdc.code.length > 0, "native USDC has no code");
        LiveUsdcProbe token = LiveUsdcProbe(usdc);
        require(token.decimals() == 6 && token.DOMAIN_SEPARATOR() != 0, "live USDC probe");

        ConfiguredSingleBuyerPilot pilot = new ConfiguredSingleBuyerPilot(
            OWNER, TREASURY, VERIFIER, ISSUER, BUYER, chain, usdc, STAKE, 250, FLOOR
        );
        require(address(pilot.asset()) == usdc && address(pilot.reserve().asset()) == usdc, "wrong live asset");
        require(address(pilot.reserve().wallet()) == address(pilot), "wrong reserve owner contract");
        require(pilot.treasury() == TREASURY && pilot.reserve().treasury() == TREASURY, "wrong treasury");
        require(pilot.controller() == OWNER && pilot.costProvider() == ISSUER && pilot.verifier() == VERIFIER, "wrong roles");
        require(pilot.pilotBuyer() == BUYER && !pilot.pilotUsed(), "pilot not fresh");
        require(pilot.MINIMUM_STAKE() == STAKE && pilot.tableLimit() == STAKE && pilot.dailyWalletLimit() == STAKE, "wrong stake");
        require(pilot.FEE_BPS() == 250 && pilot.FEE_FLOOR() == FLOOR, "wrong price");
        require(pilot.fee(STAKE) == FLOOR && STAKE - pilot.fee(STAKE) == 420_000, "floor not applied");
        require(pilot.fee(800_000) == FLOOR && pilot.fee(800_400) == 20_010, "percentage crossover");
        require(token.balanceOf(address(pilot)) == 0 && token.balanceOf(address(pilot.reserve())) == 0, "nonempty fresh escrow");
        require(pilot.paused() && pilot.costBound() == 0, "pilot must fail closed");
        (bytes32 reject,,) = pilot.checkAdmission(BUYER, STAKE);
        require(reject == "paused", "could fund before release");

        _checkNoBatch(pilot);

        emit log_named_uint("forkChainId", chain);
        emit log_named_uint("forkBlock", block.number);
        emit log_named_address("nativeUsdc", usdc);
        emit log_named_uint("nativeUsdcDecimals", token.decimals());
    }

    function _checkNoBatch(ConfiguredSingleBuyerPilot pilot) private {
        bytes32[5] memory hashes;
        bytes[5] memory signatures;
        for (uint256 i; i < signatures.length; ++i) signatures[i] = "";
        (bool batchSuccess, bytes memory batchData) = address(pilot).call(
            abi.encodeWithSignature("settleFirstBatch(bytes32,bytes32[5],bytes[5])", bytes32(0), hashes, signatures)
        );
        require(!batchSuccess && batchData.length == 0, "batch selector must not be callable");
    }

    function testSameFactoryAndSaltDoNotEqualizeDifferentConstructorArgs() external pure {
        bytes32 mainnetInit = _initHash(8453, BASE_USDC);
        bytes32 sepoliaInit = _initHash(84532, SEPOLIA_USDC);
        bytes32 fixedSalt = keccak256("RISE-pilot-demo-salt");
        address factory = address(0xc0fe);
        require(mainnetInit != sepoliaInit, "constructor args absent from init code");
        require(_create2(factory, fixedSalt, mainnetInit) != _create2(factory, fixedSalt, sepoliaInit), "same address");
    }

    function _initHash(uint256 chain, address token) private pure returns (bytes32) {
        return keccak256(abi.encodePacked(
            type(ConfiguredSingleBuyerPilot).creationCode,
            abi.encode(OWNER, TREASURY, VERIFIER, ISSUER, BUYER, chain, token, STAKE, uint16(250), FLOOR)
        ));
    }

    function _create2(address factory, bytes32 salt, bytes32 initHash) private pure returns (address) {
        return address(uint160(uint256(keccak256(abi.encodePacked(hex"ff", factory, salt, initHash)))));
    }
}
