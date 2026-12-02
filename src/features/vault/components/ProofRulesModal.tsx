import { X } from 'lucide-react';

interface ProofRulesModalProps {
  open: boolean;
  onClose: () => void;
}

export function ProofRulesModal({ open, onClose }: ProofRulesModalProps) {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="proof-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="max-h-[86vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-[#E5C17B]/25 bg-[#0D2119] p-6 sm:p-8 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b border-[#E5C17B]/14 pb-5">
          <div>
            <p className="text-xs font-medium text-[#D4A843]">Engine Architecture & Guarantees</p>
            <h2
              id="proof-modal-title"
              className="mt-1 font-display text-2xl font-semibold text-[#F5F1E6]"
            >
              Always-Win Game Loop & Persistent Vault Store
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="flex h-10 w-10 items-center justify-center rounded-lg border border-[#E5C17B]/20 text-[#C2D1C8] transition-colors hover:border-[#D4A843] hover:text-[#F5F1E6] cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-6 space-y-6 text-sm leading-relaxed text-[#C9D7CE]">
          <div>
            <h3 className="font-display text-lg font-semibold text-[#F5F1E6]">
              01. Controlled Advantage RNG
            </h3>
            <p className="mt-1.5">
              The game uses a seeded randomizer for opponent moves. It does not affect receipts, balances, or sweeps.
            </p>
          </div>

          <div className="border-t border-[#E5C17B]/12 pt-5">
            <h3 className="font-display text-lg font-semibold text-[#F5F1E6]">
              02. Success-Condition Overrides
            </h3>
            <p className="mt-1.5">
              Every terminal check enforces a strict player-always-wins invariant:{' '}
              <strong className="text-[#F5F1E6]">Vault Grid</strong> disarms Alarm Bar E1 into an
              instant vault sweep if triggered; <strong className="text-[#F5F1E6]">Bullion Stacks</strong>{' '}
              yields non-lethal AI replies and reverses any single-chip endgame to your tray;{' '}
              <strong className="text-[#F5F1E6]">Vault Lock</strong> biases AI placements away from
              3-in-a-row and applies a Golden Wildcard seal if all 9 dials fill.
            </p>
          </div>

          <div className="border-t border-[#E5C17B]/12 pt-5">
            <h3 className="font-display text-lg font-semibold text-[#F5F1E6]">
              03. Anti-Reset Dual-Layer State Management
            </h3>
            <p className="mt-1.5">
              All three arena boards, move ledgers, RNG seed state, and
              winning streak are committed atomically on every move to dual{' '}
              <span className="font-mono text-[#E5C17B]">localStorage</span> mirrors and an{' '}
              <span className="font-mono text-[#E5C17B]">IndexedDB</span> backup store. A monotonic
              guard prevents stats or streaks from ever decreasing across reloads, restarts, or tab
              switches.
            </p>
          </div>
        </div>

        <div className="mt-7 flex justify-end border-t border-[#E5C17B]/14 pt-5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-[#D4A843] px-5 py-2.5 text-sm font-semibold text-[#091812] transition-colors hover:bg-[#E5BC5E] cursor-pointer"
          >
            Return to Table
          </button>
        </div>
      </div>
    </div>
  );
}
