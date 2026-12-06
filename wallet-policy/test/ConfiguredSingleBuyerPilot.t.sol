// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ConfiguredSingleBuyerPilot} from "../src/ConfiguredSingleBuyerPilot.sol";
import {BaseSingleBuyerPilotCore} from "../src/BaseSingleBuyerPilot.sol";
import {BaseJobEscrowCore} from "../src/BaseJobEscrow.sol";
import {RailReserveCage, RailWalletPolicy} from "../src/RailWalletPolicy.sol";
import {EscrowVm} from "./BaseJobEscrow.t.sol";
import {ReceiveTestToken} from "./BaseCohortEscrow.t.sol";

interface ConfiguredPilotVm is EscrowVm {
    function expectRevert(bytes calldata data) external;
}

contract ConfiguredUsdcFixture is ReceiveTestToken {
    uint8 public immutable decimals;

    constructor(uint8 decimals_) {
        decimals = decimals_;
    }
}

contract ConfiguredSingleBuyerPilotTest {
    ConfiguredPilotVm constant vm =
        ConfiguredPilotVm(address(uint160(uint256(keccak256("hevm cheat code")))));

    uint96 constant STAKE = 440_000;
    uint96 constant FEE_FLOOR = 20_000;
    uint96 constant RESERVE = 8_800_000;
    uint16 constant FEE_BPS = 250;
    uint256 constant BUYER_KEY = 800;
    uint256 constant VERIFIER_KEY = 801;
    uint256 constant PROVIDER_KEY = 802;

    bytes32 constant QUOTE = keccak256(
        "CostQuote(uint96 execution,uint96 verification,uint96 network,uint96 refund,uint64 expiry,bytes32 evidence,uint64 sequence)"
    );
    bytes32 constant REPORT = keccak256(
        "Report(bytes32 job,address buyer,address seller,uint96 stake,bytes32 terms,bool passed,bytes32 executionHash)"
    );
    bytes32 constant TERMS = keccak256("configured pilot terms");
    bytes32 constant EXECUTION = keccak256("configured result");

    address constant SELLER = address(0x501);
    address constant TREASURY = address(0x502);
    address constant STRANGER = address(0x503);
    ConfiguredUsdcFixture token;
    ConfiguredSingleBuyerPilot wallet;
    address buyer;
    address verifier;
    address provider;
    uint64 expiry;

    function setUp() public {
        vm.chainId(8453);
        vm.warp(50 days);
        buyer = vm.addr(BUYER_KEY);
        verifier = vm.addr(VERIFIER_KEY);
        provider = vm.addr(PROVIDER_KEY);
        token = new ConfiguredUsdcFixture(6);
        wallet = _deploy(address(token), 8453, STAKE, FEE_BPS, FEE_FLOOR);
        expiry = uint64(block.timestamp + 3600);
    }

    function _deploy(address asset, uint256 chainId, uint96 minimum, uint16 bps, uint96 floor)
        private returns (ConfiguredSingleBuyerPilot)
    {
        return new ConfiguredSingleBuyerPilot(
            address(this), TREASURY, verifier, provider, buyer, chainId, asset, minimum, bps, floor
        );
    }

    function _signed(uint256 key, bytes32 payload) private returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, keccak256(abi.encodePacked(hex"1901", wallet.domain(), payload)));
        return abi.encodePacked(r, s, v);
    }

    function _quote() private {
        bytes32 evidence = wallet.COST_TERMS_HASH();
        bytes32 quote = keccak256(abi.encode(QUOTE, 1_000, 1_000, 1_000, 1_000, expiry, evidence, 1));
        wallet.submitCostQuote(1_000, 1_000, 1_000, 1_000, expiry, evidence, 1, _signed(PROVIDER_KEY, quote));
    }

    function _ready() private {
        _quote();
        token.mint(address(wallet.reserve()), RESERVE);
        token.mint(buyer, STAKE);
        wallet.pauseAll(false);
    }

    function _order() private view returns (BaseSingleBuyerPilotCore.PilotOrder memory) {
        return BaseSingleBuyerPilotCore.PilotOrder(SELLER, TERMS, expiry, 1, "one-use order");
    }

    function _deposit(bytes32 job)
        private returns (BaseJobEscrowCore.DepositAuthorization memory authorization)
    {
        authorization.validAfter = block.timestamp - 1;
        authorization.validBefore = expiry;
        bytes32 digest = token.digest(
            token.receiveType(), buyer, address(wallet), STAKE, authorization.validAfter, authorization.validBefore, job
        );
        (authorization.v, authorization.r, authorization.s) = vm.sign(BUYER_KEY, digest);
    }

    function _fund() private returns (bytes32 job) {
        BaseSingleBuyerPilotCore.PilotOrder memory order = _order();
        job = wallet.pilotJobId(order);
        bytes memory consent = _signed(BUYER_KEY, job);
        BaseJobEscrowCore.DepositAuthorization memory authorization = _deposit(job);
        require(wallet.fundPilot(order, consent, authorization) == job, "fund returns agreed job");
        require(token.balanceOf(address(wallet)) == STAKE && wallet.outstanding() == STAKE, "principal escrowed");
    }

    function _report(bytes32 job, bool passed) private returns (bytes memory) {
        bytes32 report = keccak256(abi.encode(REPORT, job, buyer, SELLER, STAKE, TERMS, passed, EXECUTION));
        return _signed(VERIFIER_KEY, report);
    }

    function _error(string memory reason) private pure returns (bytes memory) {
        return abi.encodeWithSignature("Error(string)", reason);
    }

    function testApprovedFeeFloorAndIntegerRoundingAbovePointEight() public view {
        require(wallet.paused() && wallet.controller() == address(this) && wallet.treasury() == TREASURY);
        require(wallet.USDC() == address(token) && address(wallet.asset()) == address(token));
        require(wallet.MINIMUM_STAKE() == STAKE && wallet.tableLimit() == STAKE && wallet.dailyWalletLimit() == STAKE);
        require(wallet.FEE_BPS() == FEE_BPS && wallet.FEE_FLOOR() == FEE_FLOOR);
        require(wallet.fee(STAKE) == FEE_FLOOR && wallet.fee(800_000) == FEE_FLOOR);
        require(wallet.fee(800_039) == FEE_FLOOR && wallet.fee(800_040) == FEE_FLOOR + 1);
        require(wallet.fee(1_000_000) == 25_000);
    }

    function testSameSourceWithDistinctNetworkConfiguration() public {
        bytes32 mainnetDomain = wallet.domain();
        vm.chainId(84532);
        ConfiguredUsdcFixture testToken = new ConfiguredUsdcFixture(6);
        ConfiguredSingleBuyerPilot onSepolia = _deploy(address(testToken), 84532, STAKE, FEE_BPS, FEE_FLOOR);
        require(onSepolia.domain() != mainnetDomain && onSepolia.USDC() == address(testToken));
        require(onSepolia.MINIMUM_STAKE() == STAKE && onSepolia.fee(STAKE) == FEE_FLOOR);
        vm.expectRevert(_error("configuration"));
        _deploy(address(testToken), 8453, STAKE, FEE_BPS, FEE_FLOOR);
    }

    function testRejectsUnsafePricingBranchesAndWrongTokenDecimals() public {
        ConfiguredUsdcFixture wrongDecimals = new ConfiguredUsdcFixture(18);
        vm.expectRevert(_error("USDC decimals"));
        _deploy(address(wrongDecimals), 8453, STAKE, FEE_BPS, FEE_FLOOR);
        vm.expectRevert(_error("pricing"));
        _deploy(address(token), 8453, STAKE, 10_000, FEE_FLOOR);
        vm.expectRevert(_error("pricing"));
        _deploy(address(token), 8453, STAKE, FEE_BPS, STAKE);
        vm.expectRevert(_error("pricing"));
        _deploy(address(token), 8453, 0, FEE_BPS, 0);
        vm.expectRevert(_error("fee required"));
        _deploy(address(token), 8453, STAKE, 0, 0);
        vm.expectRevert(_error("independent provider"));
        new ConfiguredSingleBuyerPilot(
            address(this), TREASURY, verifier, verifier, buyer, 8453, address(token), STAKE, FEE_BPS, FEE_FLOOR
        );
    }

    function testAdmissionRequiresExactStakeAuthorizedBuyerAndSeparateReserve() public {
        _quote();
        wallet.pauseAll(false);
        token.mint(address(wallet), STAKE);
        token.mint(address(wallet.reserve()), RESERVE - 1);
        (bytes32 reason, uint256 value, uint256 needed) = wallet.checkAdmission(buyer, STAKE);
        require(reason == "reserve_shortfall" && value == RESERVE - 1 && needed == RESERVE);
        token.mint(address(wallet.reserve()), 1);
        (reason,,) = wallet.checkAdmission(buyer, STAKE - 1);
        require(reason == "below_stake_floor");
        (reason,,) = wallet.checkAdmission(buyer, STAKE + 1);
        require(reason == "over_table_limit");
        (reason,,) = wallet.checkAdmission(STRANGER, STAKE);
        require(reason == "pilot_buyer_required");
        (reason,,) = wallet.checkAdmission(buyer, STAKE);
        require(reason == 0);
    }

    function testNoBatchEntryAndGenericFundingCannotConsumePilot() public {
        _ready();
        vm.prank(buyer);
        vm.expectRevert(_error("signed pilot order required"));
        wallet.fund("ordinary", SELLER, STAKE, TERMS, expiry);
        (bool batchOk,) = address(wallet).call(abi.encodeWithSignature("activeFirstBatch()"));
        require(!batchOk && !wallet.pilotUsed() && token.balanceOf(buyer) == STAKE);
    }

    function testExactSettlementDoesNotSpendReserveAndReplayReverts() public {
        _ready();
        BaseSingleBuyerPilotCore.PilotOrder memory order = _order();
        bytes32 job = wallet.pilotJobId(order);
        bytes memory consent = _signed(BUYER_KEY, job);
        BaseJobEscrowCore.DepositAuthorization memory authorization = _deposit(job);
        wallet.fundPilot(order, consent, authorization);
        wallet.settle(job, true, EXECUTION, _report(job, true));
        require(token.balanceOf(SELLER) == STAKE - FEE_FLOOR && token.balanceOf(TREASURY) == FEE_FLOOR);
        require(token.balanceOf(address(wallet)) == 0 && wallet.outstanding() == 0);
        require(wallet.pilotUsed() && token.authorizationState(buyer, job) && wallet.settledJobCount() == 1);
        require(token.balanceOf(address(wallet.reserve())) == RESERVE);
        vm.expectRevert(
            abi.encodeWithSelector(RailWalletPolicy.Rejected.selector, bytes32("pilot_already_used"), 0, STAKE)
        );
        wallet.fundPilot(order, consent, authorization);
        require(token.balanceOf(TREASURY) == FEE_FLOOR && token.balanceOf(SELLER) == STAKE - FEE_FLOOR);
    }

    function testSignedFailureReturnsFullPrincipalWithoutFee() public {
        _ready();
        bytes32 job = _fund();
        wallet.settle(job, false, EXECUTION, _report(job, false));
        _assertRefund();
    }

    function testTimeoutRefundDoesNotRequireControllerAndCannotReplay() public {
        _ready();
        bytes32 job = _fund();
        vm.warp(expiry);
        vm.expectRevert(_error("not expired"));
        wallet.refundExpired(job);
        vm.warp(expiry + 1);
        vm.prank(STRANGER);
        wallet.refundExpired(job);
        _assertRefund();
        vm.expectRevert(_error("not expired"));
        wallet.refundExpired(job);
    }

    function _assertRefund() private view {
        require(token.balanceOf(buyer) == STAKE && token.balanceOf(SELLER) == 0 && token.balanceOf(TREASURY) == 0);
        require(token.balanceOf(address(wallet)) == 0 && wallet.outstanding() == 0 && wallet.settledJobCount() == 0);
        require(wallet.pilotUsed() && token.balanceOf(address(wallet.reserve())) == RESERVE);
    }

    function testControllerHoldsAndTreasuryReserveWithdrawalConditions() public {
        _ready();
        RailReserveCage cage = wallet.reserve();
        vm.prank(STRANGER);
        vm.expectRevert(_error("controller"));
        wallet.pauseAll(true);
        vm.prank(STRANGER);
        vm.expectRevert(_error("controller"));
        wallet.holdLane(RailWalletPolicy.Lane.Payout, true);
        vm.prank(TREASURY);
        vm.expectRevert(_error("reserve locked"));
        cage.returnReserve(1);

        bytes32 job = _fund();
        wallet.pauseAll(true);
        vm.prank(TREASURY);
        vm.expectRevert(_error("reserve locked"));
        cage.returnReserve(1);
        wallet.pauseAll(false);

        bytes memory proof = _report(job, true);
        wallet.holdLane(RailWalletPolicy.Lane.Payout, true);
        vm.expectRevert(abi.encodeWithSelector(RailWalletPolicy.Halted.selector, RailWalletPolicy.Lane.Payout));
        wallet.settle(job, true, EXECUTION, proof);
        require(wallet.outstanding() == STAKE && token.balanceOf(TREASURY) == 0);
        wallet.holdLane(RailWalletPolicy.Lane.Payout, false);
        wallet.settle(job, true, EXECUTION, proof);

        wallet.pauseAll(true);
        vm.prank(STRANGER);
        vm.expectRevert(_error("reserve locked"));
        cage.returnReserve(1);
        vm.prank(TREASURY);
        cage.returnReserve(1);
        require(token.balanceOf(TREASURY) == FEE_FLOOR + 1 && token.balanceOf(address(wallet.reserve())) == RESERVE - 1);
    }
}
