begin;
-- Keep records and webhook privileges. Retire direct public catalog and public sales feed.
revoke all on table public.nft_collection from public, anon, authenticated;
revoke execute on function public.get_recent_nft_sales() from public, anon, authenticated;
grant select on table public.nft_collection to service_role;
notify pgrst, 'reload schema';
commit;
