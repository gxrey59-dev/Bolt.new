// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "../src/RailWalletPolicy.sol";

interface Vm {
    function warp(uint256 timestamp) external;
    function prank(address who) external;
    function expectRevert(bytes calldata data) external;
}

contract SandboxToken is IBaseUSDC {
    mapping(address => uint256) public override balanceOf;

    function mint(address who, uint256 amount) external {
        balanceOf[who] += amount;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        return true;
    }
}

    // No production contract has a volume-seeding or minting entry point.
    contract SandboxWallet is RailWalletPolicy {
        constructor(IBaseUSDC t, address owner) RailWalletPolicy(t, owner, owner, 5e6, 10e6) {}

        function fixtureVolume(address who, uint96 amount) external {
            _recordVolume(who, amount);
        }

        function admit(bytes32 id, address who, uint96 amount) external {
            _admit(id, who, amount);
        }

        function queue() external view {
            _requireRunning(Lane.Queue);
        }

        function settle(bytes32 id, bool pass) external {
            _finish(id, pass);
        }

        function payout() external view {
            _requireRunning(Lane.Payout);
        }
    }

    contract RailWalletPolicyTest {
        Vm constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
        SandboxToken asset;
        SandboxWallet wallet;
        address constant BUYER = address(99);

        function setUp() public {
            vm.warp(100 days);
            asset = new SandboxToken();
            wallet = new SandboxWallet(asset, address(this));
            wallet.pauseAll(false);
        }

        function cost(uint96 value) private {
            wallet.setCostBound(value, uint64(block.timestamp + 1 days), keccak256("SANDBOX cost bound"));
        }

        function history() private {
            for (uint160 i = 1; i <= 5; i++) {
                wallet.fixtureVolume(address(i), 20e6);
            }
        }

        function ready() private {
            cost(100_000);
            asset.mint(address(wallet.reserve()), 100e6);
            history();
        }

        function expectCode(address who, uint96 size, bytes32 expected) private view {
            (bytes32 code,,) = wallet.checkAdmission(who, size);
            require(code == expected, "wrong admission result");
        }

        function testPriceFloorStrictMarginAndExpiredCost() public {
            require(wallet.fee(5e6) == 125000);
            expectCode(BUYER, 4_999_999, "below_stake_floor");
            expectCode(BUYER, 5e6, "cost_unverified");
            cost(125000);
            expectCode(BUYER, 5e6, "nonpositive_margin");
            cost(124999);
            expectCode(BUYER, 5e6, "reserve_shortfall");
            vm.warp(block.timestamp + 1 days);
            expectCode(BUYER, 5e6, "cost_unverified");
        }

        function testStructuredTableLimitAndRollingWalletSpend() public {
            (bytes32 code, uint256 max, uint256 req) = wallet.checkAdmission(BUYER, 5_000_001);
            require(code == "over_table_limit" && max == 5e6 && req == 5_000_001);
            vm.expectRevert(abi.encodeWithSelector(RailWalletPolicy.Rejected.selector, code, max, req));
            wallet.admit("oversize", BUYER, 5_000_001);
            ready();
            wallet.admit("a", BUYER, 5e6);
            wallet.admit("b", BUYER, 5e6);
            expectCode(BUYER, 5e6, "wallet_spend_limit");
            vm.warp(block.timestamp + 1 days);
            cost(100000);
            expectCode(BUYER, 5e6, 0);
        }

        function testReserveUsesCageExcludesPrincipalAndLocksOutstanding() public {
            cost(100000);
            history();
            asset.mint(address(wallet), 100e6);
            expectCode(BUYER, 5e6, "reserve_shortfall");
            asset.mint(address(wallet.reserve()), 99_999_999);
            expectCode(BUYER, 5e6, "reserve_shortfall");
            asset.mint(address(wallet.reserve()), 1);
            wallet.admit("a", BUYER, 5e6);
            wallet.pauseAll(true);
            RailReserveCage cage = wallet.reserve();
            vm.expectRevert(abi.encodeWithSignature("Error(string)", "reserve locked"));
            cage.returnReserve(1);
            wallet.pauseAll(false);
            wallet.settle("a", false);
            wallet.pauseAll(true);
            wallet.reserve().returnReserve(1);
            wallet.pauseAll(false);
            expectCode(BUYER, 5e6, "reserve_shortfall");
        }

        function testConcentrationColdStartExactWindowAndInflight() public {
            cost(100000);
            asset.mint(address(wallet.reserve()), 100e6);
            expectCode(BUYER, 5e6, "no_settled_history");
            wallet.fixtureVolume(BUYER, 5e6);
            wallet.fixtureVolume(address(1), 40e6);
            wallet.admit("a", BUYER, 5e6);
            expectCode(BUYER, 5e6, "buyer_concentration");
            wallet.settle("a", false);
            wallet.fixtureVolume(address(2), 10e6);
            wallet.admit("b", BUYER, 5e6);
            wallet.settle("b", true);
            (uint256 own, uint256 all) = wallet.volume30Days(BUYER);
            require(own == 10e6 && all == 60e6);
            vm.warp(block.timestamp + 30 days);
            cost(100000);
            (own, all) = wallet.volume30Days(BUYER);
            require(own == 0 && all == 0);
            expectCode(BUYER, 5e6, "no_settled_history");
        }

        function testPauseStopsFourWalletLanesAndPreservesReservation() public {
            ready();
            wallet.admit("a", BUYER, 5e6);
            wallet.pauseAll(true);
            for (uint8 lane; lane < 4; lane++) {
                vm.expectRevert(abi.encodeWithSelector(RailWalletPolicy.Halted.selector, lane));
                if (lane == 0) wallet.admit("b", BUYER, 5e6);
                if (lane == 1) wallet.settle("a", true);
                if (lane == 2) wallet.queue();
                if (lane == 3) wallet.payout();
            }
            require(wallet.outstanding() == 5e6);
            vm.prank(BUYER);
            vm.expectRevert(abi.encodeWithSignature("Error(string)", "controller"));
            wallet.pauseAll(false);
            wallet.pauseAll(false);
            wallet.settle("a", true);
            vm.expectRevert(abi.encodeWithSignature("Error(string)", "no active exposure"));
            wallet.settle("a", true);
        }
    }
