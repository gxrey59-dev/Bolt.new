import { useState } from 'react';
import { isAddress } from 'viem';
import { prepareCreatorMint } from './nftReceipts';

export default function MintPreparation({owner}:{owner:string|null}) {
  const [contract,setContract]=useState(''), [recipient,setRecipient]=useState(''), [uri,setUri]=useState('');
  const [status,setStatus]=useState(''),[busy,setBusy]=useState(false);
  async function prepare() {
    const target=recipient.trim() || owner;
    if (!owner || !isAddress(owner) || !isAddress(contract.trim()) || !target || !isAddress(target)) {
      setStatus('A verified owner wallet, creator contract and recipient address are required.');return;
    }
    setBusy(true);setStatus('');
    try {
      const packet=await prepareCreatorMint(contract.trim() as `0x${string}`,owner,target,uri.trim());
      const url=URL.createObjectURL(new Blob([JSON.stringify(packet,null,2)],{type:'application/json'}));
      const a=document.createElement('a');a.href=url;a.download='rise-base-unsigned-mint.json';
      document.body.append(a);a.click();a.remove();window.setTimeout(()=>URL.revokeObjectURL(url),1000);
      setStatus('Unsigned transaction downloaded. Review the recipient, collection and network fee in your wallet before signing.');
    } catch(e) {setStatus(e instanceof Error && /^(Provide|This collection|Collection does|A nonzero)/.test(e.message)?e.message:'Could not confirm ownership, simulate this mint, or estimate its gas on Base.');}
    finally {setBusy(false);}
  }
  return <section className="mc-secondary" aria-label="Prepare Base mint"><header className="mc-zone"><h2>Prepare Base mint</h2></header>
    <div className="mc-secondary-body"><p>Prepare an unsigned mint for a Manifold-compatible ERC-721 collection owned by your configured RISE wallet. Signing and network fees are handled in your wallet.</p>
    <form className="mc-form" onSubmit={e=>{e.preventDefault();void prepare();}}>
      <label>Creator contract <input value={contract} required disabled={busy} onChange={e=>{setContract(e.target.value);setStatus('');}} placeholder="0x…" /></label>
      <label>Recipient <input value={recipient} disabled={busy} onChange={e=>{setRecipient(e.target.value);setStatus('');}} placeholder={owner??'0x…'} /></label>
      <label>Metadata URI <input value={uri} required disabled={busy} onChange={e=>{setUri(e.target.value);setStatus('');}} placeholder="ipfs://…" /></label>
      <button disabled={busy || !owner}>{busy?'Checking contract…':'Prepare unsigned mint'}</button>
    </form>{status && <p role="status">{status}</p>}</div></section>;
}
