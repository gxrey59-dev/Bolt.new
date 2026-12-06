// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;
import "./BaseJobEscrow.t.sol";
import "../src/BaseStarterEscrow.sol";

contract ReceiveTestToken is EscrowTestToken {
    bytes32 public constant receiveType = keccak256(
        "ReceiveWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce)"
    );
    bytes32 public constant transferType = keccak256(
        "TransferWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce)"
    );
    mapping(address => mapping(bytes32 => bool)) public authorizationState;

    function receiveWithAuthorization(
        address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce,
        uint8 v, bytes32 r, bytes32 s
    ) external {
        require(msg.sender == to && validAfter < block.timestamp && block.timestamp < validBefore, "authorization window");
        require(!authorizationState[from][nonce], "used");
        require(ecrecover(digest(receiveType, from, to, value, validAfter, validBefore, nonce), v, r, s) == from, "authorization signature");
        authorizationState[from][nonce] = true;
        balanceOf[from] -= value;
        balanceOf[to] += value;
    }

    function digest(bytes32 kind, address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce)
        public view returns (bytes32)
    {
        bytes32 domain = keccak256(abi.encode(
            keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
            block.chainid == 84532 ? keccak256("USDC") : keccak256("USD Coin"),
            keccak256("2"), block.chainid, address(this)
        ));
        return keccak256(abi.encodePacked(hex"1901", domain,
            keccak256(abi.encode(kind, from, to, value, validAfter, validBefore, nonce))));
    }
}

contract BaseCohortEscrowTest {
    EscrowVm constant vm = EscrowVm(address(uint160(uint256(keccak256("hevm cheat code")))));
    ReceiveTestToken constant token = ReceiveTestToken(0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913);
    uint96 constant stake = 200_000;
    bytes32 constant evidence = keccak256("fixture eligibility evidence");
    bytes32 constant reportType = keccak256(
        "Report(bytes32 job,address buyer,address seller,uint96 stake,bytes32 terms,bool passed,bytes32 executionHash)"
    );
    uint64 expiry;
    BaseStarterEscrow wallet;
    mapping(address => uint256) keys;

    function setUp() public {
        vm.chainId(8453);
        vm.warp(40 days);
        vm.etch(address(token), type(ReceiveTestToken).runtimeCode);
        wallet = new BaseStarterEscrow(address(this), address(this), vm.addr(42), vm.addr(43));
        expiry = uint64(block.timestamp + 3600);
        bytes32 costTerms = wallet.COST_TERMS_HASH();
        bytes32 quote = keccak256(
            abi.encode(
                keccak256(
                    "CostQuote(uint96 execution,uint96 verification,uint96 network,uint96 refund,uint64 expiry,bytes32 evidence,uint64 sequence)"
                ),
                1000,
                1000,
                1000,
                1000,
                expiry,
                costTerms,
                1
            )
        );
        wallet.submitCostQuote(1000, 1000, 1000, 1000, expiry, costTerms, 1, sign(43, quote));
        wallet.pauseAll(false);
    }

    function sign(uint256 key, bytes32 h) private returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, keccak256(abi.encodePacked(hex"1901", wallet.domain(), h)));
        return abi.encodePacked(r, s, v);
    }

    function orders() private returns (BaseCohortEscrow.FirstBatch memory b) {
        b.deadline = expiry;
        b.sequence = 1;
        b.stake = stake;
        b.nonce = "fixture";
        for (uint256 i = 0; i < 5; i++) {
            address buyer = vm.addr(i + 100);
            keys[buyer] = i + 100;
            token.mint(buyer, stake);
            vm.prank(buyer);
            token.approve(address(wallet), stake);
            uint256 pos = i;
            while (pos > 0 && b.orders[pos - 1].buyer > buyer) {
                b.orders[pos] = b.orders[pos - 1];
                pos--;
            }
            b.orders[pos] = BaseCohortEscrow.FirstOrder(
                buyer, address(uint160(i + 200)), keccak256(abi.encode("terms", i))
            );
        }
    }

    function signedDeposits(BaseCohortEscrow.FirstBatch memory b)
        private returns (BaseJobEscrowCore.DepositAuthorization[5] memory deposits)
    {
        for (uint256 i = 0; i < 5; i++) {
            address buyer = b.orders[i].buyer;
            vm.prank(buyer);
            token.approve(address(wallet), 0);
            deposits[i] = signedDeposit(b, i, token.receiveType());
        }
    }

    function signedDeposit(BaseCohortEscrow.FirstBatch memory b, uint256 index, bytes32 kind)
        private returns (BaseJobEscrowCore.DepositAuthorization memory deposit)
    {
        address buyer = b.orders[index].buyer;
        bytes32 job = wallet.firstJobId(wallet.firstBatchHash(b), index);
        deposit.validAfter = block.timestamp - 1;
        deposit.validBefore = b.deadline;
        bytes32 digest = token.digest(kind, buyer, address(wallet), b.stake, deposit.validAfter, deposit.validBefore, job);
        (deposit.v, deposit.r, deposit.s) = vm.sign(keys[buyer], digest);
    }

    function testSignedUSDCDepositsUseNoAllowanceAndRefundOriginalBuyers() public {
        BaseCohortEscrow.FirstBatch memory b = orders();
        (bytes[5] memory consents, bytes memory proof) = auth(b);
        BaseJobEscrowCore.DepositAuthorization[5] memory deposits = signedDeposits(b);
        token.mint(address(wallet.reserve()), 4e6);
        bytes32 id = wallet.fundFirstBatchWithAuthorization(b, consents, evidence, proof, deposits);
        require(token.balanceOf(address(wallet)) == 1e6 && token.balanceOf(address(this)) == 0);
        for (uint256 i = 0; i < 5; i++) {
            address buyer = b.orders[i].buyer;
            require(token.allowance(buyer, address(wallet)) == 0 && token.balanceOf(buyer) == 0);
            require(token.authorizationState(buyer, wallet.firstJobId(id, i)));
        }
        wallet.settle(wallet.firstJobId(id, 1), false, "failed", report(b, id, 1, false, "failed"));
        require(wallet.outstanding() == 0 && token.balanceOf(address(this)) == 0);
        for (uint256 i = 0; i < 5; i++) require(token.balanceOf(b.orders[i].buyer) == stake);
        vm.expectRevert();
        wallet.fundFirstBatchWithAuthorization(b, consents, evidence, proof, deposits);
    }

    function testAnInvalidDepositOrPausedIntakeCannotTakeAnyStake() public {
        BaseCohortEscrow.FirstBatch memory b = orders();
        (bytes[5] memory consents, bytes memory proof) = auth(b);
        BaseJobEscrowCore.DepositAuthorization[5] memory deposits = signedDeposits(b);
        token.mint(address(wallet.reserve()), 3_999_999);
        vm.expectRevert();
        wallet.fundFirstBatchWithAuthorization(b, consents, evidence, proof, deposits);
        token.mint(address(wallet.reserve()), 1);
        wallet.holdLane(RailWalletPolicy.Lane.Intake, true);
        vm.expectRevert();
        wallet.fundFirstBatchWithAuthorization(b, consents, evidence, proof, deposits);
        wallet.holdLane(RailWalletPolicy.Lane.Intake, false);
        deposits[4] = signedDeposit(b, 4, token.transferType());
        vm.expectRevert();
        wallet.fundFirstBatchWithAuthorization(b, consents, evidence, proof, deposits);
        require(wallet.activeFirstBatch() == 0 && wallet.outstanding() == 0 && token.balanceOf(address(wallet)) == 0);
        bytes32 id = wallet.firstBatchHash(b);
        for (uint256 i = 0; i < 5; i++) {
            require(token.balanceOf(b.orders[i].buyer) == stake);
            require(!token.authorizationState(b.orders[i].buyer, wallet.firstJobId(id, i)));
        }
    }

    function auth(BaseCohortEscrow.FirstBatch memory b) private returns (bytes[5] memory sigs, bytes memory proof) {
        bytes32 id = wallet.firstBatchHash(b);
        for (uint256 i = 0; i < 5; i++) {
            sigs[i] = sign(keys[b.orders[i].buyer], id);
        }
        proof =
            sign(
            42, keccak256(abi.encode(keccak256("IndependentBuyers(bytes32 batch,bytes32 evidence)"), id, evidence))
        );
    }

    function fund(BaseCohortEscrow.FirstBatch memory b) private returns (bytes32 id) {
        (bytes[5] memory sigs, bytes memory proof) = auth(b);
        return wallet.fundFirstBatch(b, sigs, evidence, proof);
    }

    function report(BaseCohortEscrow.FirstBatch memory b, bytes32 id, uint256 index, bool pass, bytes32 h)
        private
        returns (bytes memory)
    {
        BaseCohortEscrow.FirstOrder memory o = b.orders[index];
        return
            sign(
                42,
                keccak256(
                    abi.encode(reportType, wallet.firstJobId(id, index), o.buyer, o.seller, b.stake, o.terms, pass, h)
                )
            );
    }

    function testStarterReserveAndJobLimitBoundaries() public {
        require(wallet.MINIMUM_STAKE() == stake && wallet.tableLimit() == stake && wallet.dailyWalletLimit() == stake);
        require(wallet.fee(stake) == 5000 && wallet.costBound() == 4000);
        address buyer = vm.addr(900);
        (bytes32 code,,) = wallet.checkAdmission(buyer, stake + 1);
        require(code == "over_table_limit");
        (code,,) = wallet.checkAdmission(buyer, stake - 1);
        require(code == "below_stake_floor");
        token.mint(address(wallet.reserve()), 3_999_999);
        BaseCohortEscrow.FirstBatch memory batch = orders();
        (bytes[5] memory consents, bytes memory proof) = auth(batch);
        vm.expectRevert();
        wallet.fundFirstBatch(batch, consents, evidence, proof);
        token.mint(address(wallet.reserve()), 1);
        wallet.fundFirstBatch(batch, consents, evidence, proof);
    }

    function testColdStartSettlesFiveWithFiveReceiptsAndEnablesOrdinaryBuyer() public {
        BaseCohortEscrow.FirstBatch memory b = orders();
        token.mint(address(wallet.reserve()), 4e6);
        bytes32 id = fund(b);
        require(
            wallet.outstanding() == 1e6 && token.balanceOf(address(wallet)) == 1e6
                && token.balanceOf(address(this)) == 0
        );
        bytes32[5] memory hashes;
        bytes[5] memory reports;
        for (uint256 i = 0; i < 5; i++) {
            hashes[i] = keccak256(abi.encode("fixture execution", i));
            reports[i] = report(b, id, i, true, hashes[i]);
        }
        bytes32 first = wallet.firstJobId(id, 0);
        vm.expectRevert();
        wallet.settle(first, true, hashes[0], reports[0]);
        bytes memory saved = reports[4];
        reports[4] = reports[0];
        vm.expectRevert();
        wallet.settleFirstBatch(id, hashes, reports);
        require(token.balanceOf(b.orders[0].seller) == 0 && wallet.outstanding() == 1e6);
        reports[4] = saved;
        wallet.settleFirstBatch(id, hashes, reports);
        for (uint256 i = 0; i < 5; i++) {
            (uint256 own, uint256 total) = wallet.volume30Days(b.orders[i].buyer);
            require(own == stake && own * 5 == total && token.balanceOf(b.orders[i].seller) == 195_000);
        }
        require(token.balanceOf(address(this)) == 25_000 && wallet.outstanding() == 0);
        (bytes32 reason,,) = wallet.checkAdmission(address(900), stake);
        require(reason == 0);
        vm.expectRevert();
        wallet.settleFirstBatch(id, hashes, reports);
    }

    function testSignedFailRefundsEntireBatchAndPreservesSpend() public {
        BaseCohortEscrow.FirstBatch memory b = orders();
        token.mint(address(wallet.reserve()), 4e6);
        bytes32 id = fund(b);
        bytes32 job = wallet.firstJobId(id, 2);
        bytes memory fail = report(b, id, 2, false, "failed");
        wallet.holdLane(RailWalletPolicy.Lane.Payout, true);
        vm.expectRevert();
        wallet.settle(job, false, "failed", fail);
        require(wallet.outstanding() == 1e6);
        wallet.holdLane(RailWalletPolicy.Lane.Payout, false);
        wallet.settle(job, false, "failed", fail);
        require(wallet.activeFirstBatch() == 0 && wallet.outstanding() == 0 && token.balanceOf(address(this)) == 0);
        for (uint256 i = 0; i < 5; i++) {
            require(token.balanceOf(b.orders[i].buyer) == stake);
            (uint256 own, uint256 total) = wallet.volume30Days(b.orders[i].buyer);
            require(own == 0 && total == 0);
            (bytes32 reason,,) = wallet.checkAdmission(b.orders[i].buyer, stake);
            require(reason == "wallet_spend_limit");
        }
    }

    function testNoEscrowWithoutEveryConsentEligibilityFundsAndReserve() public {
        BaseCohortEscrow.FirstBatch memory b = orders();
        (bytes[5] memory sigs, bytes memory proof) = auth(b);
        vm.expectRevert();
        wallet.fundFirstBatch(b, sigs, evidence, proof);
        token.mint(address(wallet.reserve()), 4e6);
        bytes memory wrongProof = sign(43, evidence);
        vm.expectRevert();
        wallet.fundFirstBatch(b, sigs, evidence, wrongProof);
        bytes memory saved = sigs[4];
        sigs[4] = sigs[2];
        vm.expectRevert();
        wallet.fundFirstBatch(b, sigs, evidence, proof);
        sigs[4] = saved;
        vm.prank(b.orders[4].buyer);
        token.approve(address(wallet), 0);
        vm.expectRevert();
        wallet.fundFirstBatch(b, sigs, evidence, proof);
        require(wallet.outstanding() == 0 && wallet.activeFirstBatch() == 0 && token.balanceOf(address(wallet)) == 0);
        for (uint256 i = 0; i < 5; i++) {
            require(token.balanceOf(b.orders[i].buyer) == stake);
        }
    }

    function testDuplicateBuyerOrSellerAsBuyerRejected() public {
        BaseCohortEscrow.FirstBatch memory b = orders();
        token.mint(address(wallet.reserve()), 4e6);
        address original = b.orders[4].buyer;
        b.orders[4].buyer = b.orders[3].buyer;
        (bytes[5] memory sigs, bytes memory proof) = auth(b);
        vm.expectRevert();
        wallet.fundFirstBatch(b, sigs, evidence, proof);
        b.orders[4].buyer = original;
        b.orders[0].seller = original;
        (sigs, proof) = auth(b);
        vm.expectRevert();
        wallet.fundFirstBatch(b, sigs, evidence, proof);
    }

    function testExpiredBatchRefundRespectsSettlementStop() public {
        BaseCohortEscrow.FirstBatch memory b = orders();
        token.mint(address(wallet.reserve()), 4e6);
        bytes32 job = wallet.firstJobId(fund(b), 0);
        vm.warp(expiry + 1);
        wallet.holdLane(RailWalletPolicy.Lane.Settlement, true);
        vm.expectRevert();
        wallet.refundExpired(job);
        wallet.holdLane(RailWalletPolicy.Lane.Settlement, false);
        wallet.refundExpired(job);
        require(
            wallet.outstanding() == 0 && token.balanceOf(address(wallet)) == 0 && token.balanceOf(address(this)) == 0
        );
        for (uint256 i = 0; i < 5; i++) {
            require(token.balanceOf(b.orders[i].buyer) == stake);
        }
    }
}
