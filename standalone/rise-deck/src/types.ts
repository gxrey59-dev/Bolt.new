import type { LucideIcon } from 'lucide-react';

export type AdapterId = 'base' | 'stripe' | 'music' | 'nft' | 'publisher' | 'operator';
export type AdapterStatus = {
  state: 'NOT_CONNECTED' | 'READY' | 'MOCK' | 'UNAVAILABLE';
  missing: string[];
  detail: string;
};
export type StatusMap = Partial<Record<AdapterId, AdapterStatus>>;
export type Snapshot = Record<string, unknown>;

export type Field = {
  id: string;
  label: string;
  type?: 'text' | 'number' | 'textarea' | 'select';
  options?: string[];
  optional?: boolean;
};
export type Action = {
  id: string;
  label: string;
  fields?: Field[];
  initial?: Record<string, string>;
  destructive?: boolean;
  adapter?: AdapterId;
  local?: 'refresh' | 'export' | 'contract';
};
export type TabSpec = {
  id: string;
  label: string;
  icon: LucideIcon;
  caption: string;
  actions: Action[];
  adapter: AdapterId;
};
