// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IBaseUSDC {
    function balanceOf(address holder) external view returns (uint256);
    function transfer(address to, uint256 amount) external returns (bool);
}

interface IReserveGuard {
    function paused() external view returns (bool);
    function outstanding() external view returns (uint256);
}

/// Separate custody address for treasury USDC. Escrow principal never contributes to its balance.
contract RailReserveCage {
    IBaseUSDC public immutable asset;
    IReserveGuard public immutable wallet;
    address public immutable treasury;

    constructor(IBaseUSDC usdc, address beneficiary) {
        asset = usdc;
        wallet = IReserveGuard(msg.sender);
        treasury = beneficiary;
    }

    function returnReserve(uint256 amount) external {
        require(msg.sender == treasury && wallet.paused() && wallet.outstanding() == 0, "reserve locked");
        require(asset.transfer(treasury, amount), "reserve transfer failed");
    }
}

uint96 constant RAIL_DEFAULT_MINIMUM_STAKE = 200_000;
uint16 constant RAIL_DEFAULT_FEE_BPS = 250;

struct RailPricing {
    uint96 minimumStake;
    uint16 feeBps;
    uint96 feeFloor;
}

function defaultRailPricing() pure returns (RailPricing memory) {
    return RailPricing(RAIL_DEFAULT_MINIMUM_STAKE, RAIL_DEFAULT_FEE_BPS, 0);
}

/// Wallet-side risk controls. No production executor or arbitrary-call entry point is supplied.
/// Integrators must route every money-moving entry point through these controls in the same transaction.
abstract contract RailWalletPolicy {
    uint256 public immutable FEE_BPS;
    uint256 public immutable MINIMUM_STAKE;
    uint256 public immutable FEE_FLOOR;
    // Bounds worst-case read/write gas. Slots from wallets outside the rolling window are recyclable.
    uint256 public constant MAX_TRACKED_BUYERS = 256;
    uint256 private constant BPS = 10_000;
    uint256 public immutable tableLimit;
    uint256 public immutable dailyWalletLimit;
    IBaseUSDC public immutable asset;
    RailReserveCage public immutable reserve;
    address public immutable controller;
    bool public paused = true;
    uint256 public outstanding;
    uint256 public settledJobCount;
    uint256 public costBound;
    uint64 public costExpires;
    bytes32 public costEvidence;
    mapping(address => uint256) public pendingStake;

    enum Lane {
        Intake,
        Settlement,
        Queue,
        Payout
    }
    error Halted(Lane lane);
    error Rejected(bytes32 reject, uint256 max, uint256 requested);

    struct Point {
        uint64 at;
        uint192 cumulative;
    }

    struct Exposure {
        address buyer;
        uint96 stake;
    }
    mapping(bytes32 => Exposure) internal jobs;
    mapping(address => Point[]) private spend;
    mapping(address => Point[]) private buyerVolume;
    Point[] private totalVolume;
    address[] private trackedBuyers;
    mapping(address => uint256) private trackedBuyerIndex;
    event PauseSet(bool paused);
    event CostBoundSet(uint256 atomic, uint64 validThrough, bytes32 evidence);
    event ExposureReserved(bytes32 indexed job, address indexed buyer, uint96 stake);

    constructor(
        IBaseUSDC usdc, address owner, address treasury, uint96 maximum, uint96 daily, RailPricing memory pricing
    ) {
        require(address(usdc).code.length > 0 && owner != address(0) && treasury != address(0), "configuration");
        require(
            pricing.minimumStake > 0 && pricing.feeBps < BPS && pricing.feeFloor < pricing.minimumStake,
            "pricing"
        );
        require(maximum >= pricing.minimumStake && daily >= maximum, "limits");
        MINIMUM_STAKE = pricing.minimumStake;
        FEE_BPS = pricing.feeBps;
        FEE_FLOOR = pricing.feeFloor;
        controller = owner;
        asset = usdc;
        reserve = new RailReserveCage(usdc, treasury);
        tableLimit = maximum;
        dailyWalletLimit = daily;
    }

    function pauseAll(bool value) external {
        require(msg.sender == controller, "controller");
        paused = value;
        emit PauseSet(value);
    }

    function setCostBound(uint96 atomic, uint64 validThrough, bytes32 evidence) external virtual {
        require(msg.sender == controller && evidence != 0, "cost evidence");
        require(validThrough > block.timestamp && validThrough <= block.timestamp + 1 days, "stale cost");
        costBound = atomic;
        costExpires = validThrough;
        costEvidence = evidence;
        emit CostBoundSet(atomic, validThrough, evidence);
    }

    function _requireRunning(Lane lane) internal view virtual {
        if (paused) revert Halted(lane);
    }

    function _append(Point[] storage points, uint96 value) private {
        uint256 len = points.length;
        uint192 sum = len == 0 ? value : points[len - 1].cumulative + value;
        if (len != 0 && points[len - 1].at == block.timestamp) points[len - 1].cumulative = sum;
        else points.push(Point(uint64(block.timestamp), sum));
    }

    // Sum entries in (now - window, now], using two cumulative values.
    function _trailing(Point[] storage points, uint256 window) private view returns (uint256) {
        uint256 end = points.length;
        if (end == 0) return 0;
        uint256 total = points[end - 1].cumulative;
        if (block.timestamp < window) return total;
        uint256 cutoff = block.timestamp - window;
        uint256 start;
        while (start < end) {
            uint256 middle = (start + end) / 2;
            if (points[middle].at <= cutoff) start = middle + 1;
            else end = middle;
        }
        return total - (start == 0 ? 0 : points[start - 1].cumulative);
    }

    function volume30Days(address buyer) public view returns (uint256 buyerSettled, uint256 allSettled) {
        return (_trailing(buyerVolume[buyer], 30 days), _trailing(totalVolume, 30 days));
    }

    function fee(uint96 stake) public view returns (uint256) {
        uint256 percentage = uint256(stake) * FEE_BPS / BPS;
        return percentage > FEE_FLOOR ? percentage : FEE_FLOOR;
    }

    /// Use the ordinal of the candidate settlement. Lifetime count only advances on successful settlement.
    function buyerCapBpsForJob(uint256 jobNumber) public pure returns (uint256) {
        if (jobNumber <= 10) return BPS;
        if (jobNumber <= 50) return 8_000;
        if (jobNumber <= 200) return 5_000;
        return 2_000;
    }

    function _concentration(address buyer, uint96 stake, bool funding) internal view returns (bytes32, uint256, uint256) {
        uint256 cap = buyerCapBpsForJob(settledJobCount + 1);
        if (cap == BPS) return (0, 0, 0);
        (uint256 own, uint256 total) = volume30Days(buyer);
        // Other wallets could fail every open job. Test this buyer against all of its own commitments.
        uint256 committed = pendingStake[buyer] + (funding ? stake : 0);
        uint256 headroom = total * cap > own * BPS ? (total * cap - own * BPS) / (BPS - cap) : 0;
        if (committed > headroom) return ("buyer_concentration", headroom, committed);

        // Check the rest of the book against the exact one-job next settlement. Previously held USDC,
        // other unsettled jobs and the reserve are never used to dilute incumbent concentration.
        uint256 maxIncumbent = (total + stake) * cap / BPS;
        bool reusable = trackedBuyers.length < MAX_TRACKED_BUYERS || trackedBuyerIndex[buyer] != 0;
        for (uint256 i; i < trackedBuyers.length; ++i) {
            address incumbent = trackedBuyers[i];
            if (incumbent == buyer) continue;
            uint256 volume = _trailing(buyerVolume[incumbent], 30 days);
            if (volume > maxIncumbent) return ("largest_wallet_concentration", maxIncumbent, volume);
            if (volume == 0) reusable = true;
        }
        if (!reusable) return ("tracked_buyers_full", MAX_TRACKED_BUYERS, MAX_TRACKED_BUYERS + 1);
        return (0, 0, 0);
    }

    function checkAdmission(address buyer, uint96 stake)
        public
        view
        virtual
        returns (bytes32 reject, uint256 max, uint256 requested)
    {
        (reject, max, requested) = _checkLimits(buyer, stake);
        if (reject != 0) return (reject, max, requested);
        return _concentration(buyer, stake, true);
    }

    function _checkLimits(address buyer, uint96 stake) internal view returns (bytes32, uint256, uint256) {
        if (paused) return ("paused", 0, stake);
        if (buyer == address(0)) return ("invalid_buyer", 0, stake);
        if (stake > tableLimit) return ("over_table_limit", tableLimit, stake);
        if (stake < MINIMUM_STAKE) return ("below_stake_floor", MINIMUM_STAKE, stake);
        uint256 spent = _trailing(spend[buyer], 1 days);
        if (spent + stake > dailyWalletLimit) return ("wallet_spend_limit", dailyWalletLimit, spent + stake);
        if (costEvidence == 0 || block.timestamp >= costExpires) return ("cost_unverified", 0, stake);
        if (fee(stake) <= costBound) return ("nonpositive_margin", fee(stake), costBound);
        uint256 balance = asset.balanceOf(address(reserve));
        uint256 needed = tableLimit * 20;
        if (outstanding + stake > needed) needed = outstanding + stake;
        if (balance < needed) return ("reserve_shortfall", balance, needed);
        return (0, 0, 0);
    }

    function _admit(bytes32 id, address buyer, uint96 stake) internal {
        _requireRunning(Lane.Intake);
        (bytes32 code, uint256 maximum, uint256 requested) = checkAdmission(buyer, stake);
        if (code != 0) revert Rejected(code, maximum, requested);
        _reserveExposure(id, buyer, stake);
    }

    function _reserveExposure(bytes32 id, address buyer, uint96 stake) internal {
        require(id != 0 && jobs[id].buyer == address(0), "job already used");
        jobs[id] = Exposure(buyer, stake);
        outstanding += stake;
        pendingStake[buyer] += stake;
        _append(spend[buyer], stake);
        emit ExposureReserved(id, buyer, stake);
    }

    // Called by the wallet in the same transaction as disbursement.
    // Failed jobs release the reservation without adding sales volume or fees.
    function _finish(bytes32 id, bool verified) internal {
        _requireRunning(Lane.Settlement);
        Exposure memory job = jobs[id];
        require(job.stake != 0, "no active exposure");
        if (verified) {
            (bytes32 code, uint256 maximum, uint256 requested) = _concentration(job.buyer, job.stake, false);
            if (code != 0) revert Rejected(code, maximum, requested);
            _recordVolume(job.buyer, job.stake);
        }
        _releaseExposure(id);
    }

    function _releaseExposure(bytes32 id) internal {
        Exposure memory job = jobs[id];
        require(job.stake != 0, "no active exposure");
        jobs[id].stake = 0; // retain buyer as replay tombstone
        outstanding -= job.stake;
        pendingStake[job.buyer] -= job.stake;
    }

    function _recordVolume(address buyer, uint96 stake) internal {
        if (trackedBuyerIndex[buyer] == 0) _trackSettledBuyer(buyer);
        _append(buyerVolume[buyer], stake);
        _append(totalVolume, stake);
        ++settledJobCount;
    }

    function _trackSettledBuyer(address buyer) private {
        uint256 len = trackedBuyers.length;
        if (len < MAX_TRACKED_BUYERS) {
            trackedBuyers.push(buyer);
            trackedBuyerIndex[buyer] = len + 1;
            return;
        }
        for (uint256 i; i < len; ++i) {
            address inactive = trackedBuyers[i];
            if (_trailing(buyerVolume[inactive], 30 days) != 0) continue;
            delete trackedBuyerIndex[inactive];
            trackedBuyers[i] = buyer;
            trackedBuyerIndex[buyer] = i + 1;
            return;
        }
        revert Rejected("tracked_buyers_full", MAX_TRACKED_BUYERS, MAX_TRACKED_BUYERS + 1);
    }
}
