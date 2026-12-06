// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "../src/BaseJobEscrow.sol";

interface EscrowVm {
    function chainId(uint256 id) external;
    function warp(uint256 timestamp) external;
    function etch(address target, bytes calldata runtime) external;
    function addr(uint256 key) external returns (address);
    function sign(uint256 key, bytes32 digest) external returns (uint8, bytes32, bytes32);
    function prank(address who) external;
    function expectRevert() external;
}

contract EscrowTestToken {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    function mint(address who, uint256 n) external {
        balanceOf[who] += n;
    }

    function approve(address who, uint256 n) external {
        allowance[msg.sender][who] = n;
    }

    function transfer(address to, uint256 n) external returns (bool) {
        balanceOf[msg.sender] -= n;
        balanceOf[to] += n;
        return true;
    }

    function transferFrom(address from, address to, uint256 n) external returns (bool) {
        allowance[from][msg.sender] -= n;
        balanceOf[from] -= n;
        balanceOf[to] += n;
        return true;
    }
}

contract EscrowFixture is BaseJobEscrow {
    constructor(address verify, address issuer) BaseJobEscrow(msg.sender, msg.sender, verify, issuer, 5e6, 10e6) {}

    function prepareTestHistory() external {
        for (uint160 i = 1; i <= 5; i++) {
            _recordVolume(address(i), 20e6);
        }
    }
}

contract BaseJobEscrowTest {
    EscrowVm constant vm = EscrowVm(address(uint160(uint256(keccak256("hevm cheat code")))));
    EscrowTestToken constant token = EscrowTestToken(0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913);
    address constant buyer = address(100);
    address constant seller = address(101);
    bytes32 constant terms = keccak256("fixture terms");
    bytes32 constant evidence = 0x3513a11d5c2fd36e6707d470eb805ddcd3d302d997444eb379edb833f86b7bea;
    bytes32 constant execution = keccak256("fixture result");
    bytes32 constant quoteType = keccak256(
        "CostQuote(uint96 execution,uint96 verification,uint96 network,uint96 refund,uint64 expiry,bytes32 evidence,uint64 sequence)"
    );
    bytes32 constant reportType = keccak256(
        "Report(bytes32 job,address buyer,address seller,uint96 stake,bytes32 terms,bool passed,bytes32 executionHash)"
    );
    EscrowFixture wallet;
    uint64 expiry;

    function setUp() public {
        vm.chainId(8453);
        vm.warp(40 days);
        vm.etch(address(token), type(EscrowTestToken).runtimeCode);
        wallet = new EscrowFixture(vm.addr(42), vm.addr(43));
        expiry = uint64(block.timestamp + 1 hours);
    }

    function sign(uint256 key, bytes32 payload) private returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, keccak256(abi.encodePacked(hex"1901", wallet.domain(), payload)));
        return abi.encodePacked(r, s, v);
    }

    function quoteSig(uint256 key) private returns (bytes memory) {
        return sign(key, keccak256(abi.encode(quoteType, 1000, 1000, 1000, 1000, expiry, evidence, 1)));
    }

    function ready() private {
        wallet.submitCostQuote(1000, 1000, 1000, 1000, expiry, evidence, 1, quoteSig(43));
        token.mint(address(wallet.reserve()), 100e6);
        token.mint(buyer, 5e6);
        vm.prank(buyer);
        token.approve(address(wallet), 5e6);
        wallet.pauseAll(false);
        wallet.prepareTestHistory();
    }

    function fund() private returns (bytes32) {
        vm.prank(buyer);
        return wallet.fund("nonce", seller, 5e6, terms, expiry);
    }

    function report(bytes32 job, bool pass) private returns (bytes memory) {
        return sign(42, keccak256(abi.encode(reportType, job, buyer, seller, 5e6, terms, pass, execution)));
    }

    function testQuoteRequiresPinnedProviderAndBindsEveryComponentAndSequence() public {
        bytes memory incorrect = quoteSig(42);
        vm.expectRevert();
        wallet.submitCostQuote(1000, 1000, 1000, 1000, expiry, evidence, 1, incorrect);
        bytes memory correct = quoteSig(43);
        vm.expectRevert();
        wallet.submitCostQuote(1000, 1000, 1000, 1001, expiry, evidence, 1, correct);
        wallet.submitCostQuote(1000, 1000, 1000, 1000, expiry, evidence, 1, correct);
        require(wallet.costBound() == 4000 && wallet.costEvidence() == evidence && wallet.costExpires() == expiry);
        vm.expectRevert();
        wallet.submitCostQuote(1000, 1000, 1000, 1000, expiry, evidence, 1, correct);
        vm.expectRevert();
        wallet.setCostBound(0, expiry, evidence);
    }

    function testEvenProviderSignedQuotesNeedReviewedTermsAndEachComponentWithinCap() public {
        bytes32 other = keccak256("different terms");
        bytes memory sig = sign(43, keccak256(abi.encode(quoteType, 1000, 1000, 1000, 1000, expiry, other, 1)));
        vm.expectRevert();
        wallet.submitCostQuote(1000, 1000, 1000, 1000, expiry, other, 1, sig);
        sig = sign(43, keccak256(abi.encode(quoteType, 0, 0, 0, 1001, expiry, evidence, 1)));
        vm.expectRevert();
        wallet.submitCostQuote(0, 0, 0, 1001, expiry, evidence, 1, sig);
        require(wallet.quoteSequence() == 0 && wallet.costEvidence() == bytes32(0));
    }

    function testOperatorAndTreasuryCannotBeTheCostSponsor() public {
        address verifier = vm.addr(42);
        vm.expectRevert();
        new BaseJobEscrow(address(this), address(2), verifier, address(this), 5e6, 10e6);
        vm.expectRevert();
        new BaseJobEscrow(address(this), address(2), verifier, address(2), 5e6, 10e6);
    }

    function testPassRequiresBoundVerdictAndPaysExactNetOnce() public {
        ready();
        bytes32 job = fund();
        bytes memory sig = report(job, true);
        vm.expectRevert();
        wallet.settle(job, false, execution, sig);
        wallet.settle(job, true, execution, sig);
        require(token.balanceOf(seller) == 4875000 && token.balanceOf(address(this)) == 125000);
        require(wallet.outstanding() == 0 && token.balanceOf(address(wallet)) == 0);
        vm.expectRevert();
        wallet.settle(job, true, execution, sig);
    }

    function testNegativeVerdictRefundRequiresPayoutLaneAndChargesNoFee() public {
        ready();
        bytes32 job = fund();
        bytes memory sig = report(job, false);
        wallet.holdLane(RailWalletPolicy.Lane.Payout, true);
        vm.expectRevert();
        wallet.settle(job, false, execution, sig);
        require(wallet.outstanding() == 5e6 && token.balanceOf(address(wallet)) == 5e6);
        wallet.holdLane(RailWalletPolicy.Lane.Payout, false);
        wallet.settle(job, false, execution, sig);
        require(token.balanceOf(buyer) == 5e6 && token.balanceOf(address(this)) == 0);
    }

    function testPreflightMatchesQueueHoldAndExpiredPrincipalIsRecoverable() public {
        ready();
        wallet.holdLane(RailWalletPolicy.Lane.Queue, true);
        (bytes32 code,,) = wallet.checkAdmission(buyer, 5e6);
        require(code == "paused");
        vm.prank(buyer);
        vm.expectRevert();
        wallet.fund("nonce", seller, 5e6, terms, expiry);
        wallet.holdLane(RailWalletPolicy.Lane.Queue, false);
        bytes32 job = fund();
        vm.expectRevert();
        wallet.refundExpired(job);
        vm.warp(expiry + 1);
        wallet.refundExpired(job);
        require(token.balanceOf(buyer) == 5e6 && wallet.outstanding() == 0);
    }
}
