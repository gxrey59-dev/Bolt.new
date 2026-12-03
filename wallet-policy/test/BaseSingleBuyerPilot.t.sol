// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "./BaseCohortEscrow.t.sol";
import "../src/BaseSingleBuyerPilot.sol";

contract BaseSingleBuyerPilotTest {
    EscrowVm constant vm = EscrowVm(address(uint160(uint256(keccak256("hevm cheat code")))));
    ReceiveTestToken constant token = ReceiveTestToken(0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913);
    uint96 constant stake = 200_000;
    uint256 constant buyerKey = 400;
    address constant seller = address(500);
    BaseSingleBuyerPilot wallet;
    address buyer;
    uint64 expiry;

    function setUp() public {
        vm.chainId(8453);
        vm.warp(40 days);
        vm.etch(address(token), type(ReceiveTestToken).runtimeCode);
        buyer = vm.addr(buyerKey);
        wallet = new BaseSingleBuyerPilot(address(this), address(this), vm.addr(42), vm.addr(43), buyer);
        expiry = uint64(block.timestamp + 3600);
        bytes32 evidence = wallet.COST_TERMS_HASH();
        bytes32 quote = keccak256(abi.encode(
            keccak256("CostQuote(uint96 execution,uint96 verification,uint96 network,uint96 refund,uint64 expiry,bytes32 evidence,uint64 sequence)"),
            1000, 1000, 1000, 1000, expiry, evidence, 1
        ));
        wallet.submitCostQuote(1000, 1000, 1000, 1000, expiry, evidence, 1, sign(43, quote));
        token.mint(address(wallet.reserve()), 4e6);
        token.mint(buyer, stake);
        wallet.pauseAll(false);
    }

    function sign(uint256 key, bytes32 payload) private returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, keccak256(abi.encodePacked(hex"1901", wallet.domain(), payload)));
        return abi.encodePacked(r, s, v);
    }

    function order() private view returns (BaseSingleBuyerPilot.PilotOrder memory) {
        return BaseSingleBuyerPilot.PilotOrder(seller, "agreed terms", expiry, 1, "unique pilot");
    }

    function authorize(bytes32 kind, bytes32 job)
        private returns (BaseJobEscrow.DepositAuthorization memory deposit)
    {
        deposit.validAfter = block.timestamp - 1;
        deposit.validBefore = expiry;
        bytes32 digest = token.digest(kind, buyer, address(wallet), stake, deposit.validAfter, deposit.validBefore, job);
        (deposit.v, deposit.r, deposit.s) = vm.sign(buyerKey, digest);
    }

    function testFirstBuyerCanSettleWithSignedReportAndExactFee() public {
        BaseSingleBuyerPilot.PilotOrder memory jobOrder = order();
        bytes32 job = wallet.pilotJobId(jobOrder);
        bytes memory consent = sign(buyerKey, job);
        BaseJobEscrow.DepositAuthorization memory deposit = authorize(token.receiveType(), job);
        (bytes32 reason,,) = wallet.checkAdmission(buyer, stake);
        require(reason == 0);
        require(wallet.fundPilot(jobOrder, consent, deposit) == job);
        require(token.balanceOf(address(wallet)) == stake && token.balanceOf(address(this)) == 0);
        require(token.balanceOf(buyer) == 0 && token.allowance(buyer, address(wallet)) == 0);
        bytes32 report = keccak256(abi.encode(
            keccak256("Report(bytes32 job,address buyer,address seller,uint96 stake,bytes32 terms,bool passed,bytes32 executionHash)"),
            job, buyer, seller, stake, jobOrder.terms, true, bytes32("verified execution")
        ));
        wallet.settle(job, true, "verified execution", sign(42, report));
        require(token.balanceOf(seller) == 195_000 && token.balanceOf(address(this)) == 5_000);
        require(token.balanceOf(address(wallet)) == 0 && wallet.outstanding() == 0);
        (uint256 own, uint256 total) = wallet.volume30Days(buyer);
        require(own == stake && total == stake && wallet.settledJobCount() == 1);
        (reason,,) = wallet.checkAdmission(buyer, stake);
        require(reason == "pilot_already_used");
        vm.expectRevert();
        wallet.fundPilot(jobOrder, consent, deposit);
    }

    function testPilotRejectsGenericFundingDirectTransferSignatureAndPausedIntake() public {
        BaseSingleBuyerPilot.PilotOrder memory jobOrder = order();
        bytes32 job = wallet.pilotJobId(jobOrder);
        bytes memory consent = sign(buyerKey, job);
        (bytes32 reason,,) = wallet.checkAdmission(address(900), stake);
        require(reason == "pilot_buyer_required");
        vm.prank(buyer);
        vm.expectRevert();
        wallet.fund("unique pilot", seller, stake, "agreed terms", expiry);
        BaseJobEscrow.DepositAuthorization memory direct = authorize(token.transferType(), job);
        vm.expectRevert();
        wallet.fundPilot(jobOrder, consent, direct);
        require(!wallet.pilotUsed() && !token.authorizationState(buyer, job) && token.balanceOf(buyer) == stake);
        BaseJobEscrow.DepositAuthorization memory deposit = authorize(token.receiveType(), job);
        wallet.holdLane(RailWalletPolicy.Lane.Intake, true);
        vm.expectRevert();
        wallet.fundPilot(jobOrder, consent, deposit);
        require(!wallet.pilotUsed() && wallet.outstanding() == 0 && token.balanceOf(address(wallet)) == 0);
    }
}
