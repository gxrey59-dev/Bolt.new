// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "./BaseJobEscrow.sol";

/// Adds an optional all-or-nothing first batch to the standard single-job wallet.
contract BaseCohortEscrow is BaseJobEscrow {
    struct FirstOrder {
        address buyer;
        address seller;
        bytes32 terms;
    }

    struct FirstBatch {
        FirstOrder[5] orders;
        uint96 stake;
        uint64 deadline;
        uint64 sequence;
        bytes32 nonce;
    }

    bytes32 private constant FIRST =
        keccak256("FirstBatch(bytes32 ordersHash,uint96 stake,uint64 deadline,uint64 quoteSequence,bytes32 nonce)");
    bytes32 private constant ELIGIBLE = keccak256("IndependentBuyers(bytes32 batch,bytes32 evidence)");
    bytes32 public activeFirstBatch;
    mapping(bytes32 => bytes32) public firstBatchOf;
    event BatchFunded(bytes32 indexed batch, bytes32 eligibilityEvidence);
    event BatchRefunded(bytes32 indexed batch, bytes32 indexed triggerJob);

    constructor(
        address owner,
        address beneficiary,
        address checkSigner,
        address quoteIssuer,
        uint96 maximum,
        uint96 daily
    ) BaseJobEscrow(owner, beneficiary, checkSigner, quoteIssuer, maximum, daily) {}

    function firstBatchHash(FirstBatch calldata b) public pure returns (bytes32) {
        return keccak256(abi.encode(FIRST, keccak256(abi.encode(b.orders)), b.stake, b.deadline, b.sequence, b.nonce));
    }

    function firstJobId(bytes32 batch, uint256 index) public pure returns (bytes32) {
        return keccak256(abi.encode(batch, index));
    }

    function checkAdmission(address buyer, uint96 stake) public view override returns (bytes32, uint256, uint256) {
        if (activeFirstBatch != 0) return ("first_batch_active", 0, stake);
        return super.checkAdmission(buyer, stake);
    }

    /// Each buyer commits to all five orders and authorizes its exact stake by signing the batch.
    /// The independent verifier attests external control of the five buyers before any token movement.
    function fundFirstBatch(
        FirstBatch calldata b,
        bytes[5] calldata consents,
        bytes32 evidence,
        bytes calldata eligibility
    ) external returns (bytes32 batch) {
        batch = _openFirstBatch(b, evidence, eligibility);
        for (uint256 i = 0; i < 5; ++i) {
            bytes32 job = _reserveFirstMember(b, batch, i, consents[i]);
            require(IPullUSDC(USDC).transferFrom(b.orders[i].buyer, address(this), b.stake), "funding failed");
            _emitFirstFunding(b, i, job);
        }
        emit BatchFunded(batch, evidence);
    }

    function _openFirstBatch(FirstBatch calldata b, bytes32 evidence, bytes calldata eligibility)
        internal
        returns (bytes32 batch)
    {
        _requireRunning(Lane.Intake);
        _requireRunning(Lane.Queue);
        (, uint256 volume) = volume30Days(address(0));
        require(
            outstanding == 0 && activeFirstBatch == 0 && volume == 0 && settledJobCount == 0,
            "first batch unavailable"
        );
        require(
            b.deadline > block.timestamp && b.deadline <= costExpires && b.sequence == quoteSequence, "quote window"
        );
        require(evidence != 0, "independence evidence");
        batch = firstBatchHash(b);
        _signed(keccak256(abi.encode(ELIGIBLE, batch, evidence)), eligibility, verifier);
        activeFirstBatch = batch;
    }

    function _reserveFirstMember(FirstBatch calldata b, bytes32 batch, uint256 i, bytes calldata consent)
        internal
        returns (bytes32 job)
    {
        FirstOrder calldata item = b.orders[i];
        require(item.buyer != address(0) && (i == 0 || item.buyer > b.orders[i - 1].buyer), "distinct sorted buyers");
        require(
            item.buyer != controller && item.buyer != treasury && item.buyer != verifier && item.buyer != costProvider,
            "external buyers"
        );
        require(item.terms != 0 && item.seller != address(0) && item.seller != verifier, "order terms");
        for (uint256 j = 0; j < 5; ++j) {
            require(item.seller != b.orders[j].buyer, "buyer is a seller");
        }
        _signed(batch, consent, item.buyer);
        (bytes32 code, uint256 maximum, uint256 requested) = _checkLimits(item.buyer, b.stake);
        if (code != 0) revert Rejected(code, maximum, requested);
        job = firstJobId(batch, i);
        _reserveExposure(job, item.buyer, b.stake);
        orders[job] = Order(item.seller, item.terms, b.deadline);
        firstBatchOf[job] = batch;
    }

    function _emitFirstFunding(FirstBatch calldata b, uint256 i, bytes32 job) internal {
        FirstOrder calldata item = b.orders[i];
        emit Funded(job, item.buyer, item.seller, b.stake, item.terms, b.deadline);
    }

    /// Validate every PASS before releasing any money. Five distinct equal stakes settle in one transaction.
    function settleFirstBatch(bytes32 batch, bytes32[5] calldata executionHashes, bytes[5] calldata signatures)
        external
    {
        _requireRunning(Lane.Settlement);
        _requireRunning(Lane.Payout);
        require(batch != 0 && activeFirstBatch == batch, "no active batch");
        (, uint256 history) = volume30Days(address(0));
        require(history == 0, "unexpected settled history");
        for (uint256 i = 0; i < 5; ++i) {
            _verifyReport(firstJobId(batch, i), true, executionHashes[i], signatures[i]);
        }
        delete activeFirstBatch;
        for (uint256 i = 0; i < 5; ++i) {
            bytes32 job = firstJobId(batch, i);
            Exposure memory e = jobs[job];
            _recordVolume(e.buyer, e.stake);
            _releaseExposure(job);
            delete firstBatchOf[job];
            _disburse(job, e, true, executionHashes[i], signatures[i]);
        }
    }

    /// A signed FAIL or expiry refunds every conditional job. Only the actual failing job carries a verdict signature.
    function _close(bytes32 job, bool passed, bytes32 executionHash, bytes memory signature) internal override {
        bytes32 batch = firstBatchOf[job];
        if (batch == 0) {
            super._close(job, passed, executionHash, signature);
            return;
        }
        require(!passed, "use atomic batch settlement");
        delete activeFirstBatch;
        for (uint256 i = 0; i < 5; ++i) {
            bytes32 member = firstJobId(batch, i);
            delete firstBatchOf[member];
            if (member == job) super._close(member, false, executionHash, signature);
            else super._close(member, false, 0, "");
        }
        emit BatchRefunded(batch, job);
    }
}
