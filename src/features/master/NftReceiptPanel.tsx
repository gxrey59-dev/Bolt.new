import { useState } from 'react';
import { isAddressEqual, isAddress, type Hash } from 'viem';
import { readNftReceipt, type NftEvidenceRow } from './nftReceipts';

export default function NftReceiptPanel({mode,wallet}:{mode:'mint'|'sales';wallet:string|null}) {
  const [hash,setHash]=useState('');
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const [rows,setRows]=useState<NftEvidenceRow[]>([]);
  const [proof,setProof]=useState('');
  async function verify() {
    const tx=hash.trim();
    setRows([]);setProof('');
    if (!/^0x[0-9a-f]{64}$/i.test(tx)) {setMessage('Enter a 32-byte Base transaction hash.');return;}
    setBusy(true);setMessage('');
    try {
      const result=await readNftReceipt(tx.toLowerCase() as Hash,mode);
      setRows(result);setProof(tx);
      setMessage(result.length ? 'Finalized Base receipt verified.' : 'No matching '+(mode==='mint'?'ERC-721 mint':'Seaport 1.6 native-ETH ERC-721 sale')+' in this receipt.');
    } catch (e) {setMessage(e instanceof Error && /^(A successful|The receipt|This batch)/.test(e.message)?e.message:'Could not verify this receipt from Base. Check the hash and try again.');}
    finally {setBusy(false);}
  }
  return <section className="mc-secondary" aria-label="Base receipt verification"><header className="mc-zone"><h2>{mode==='mint'?'Base mint receipts':'Base marketplace sales'}</h2></header>
    <div className="mc-secondary-body"><p>{mode==='mint'?'Verify an existing ERC-721 mint by contract, token ID and recipient.':'Inspect finalized Seaport 1.6 sales of individual ERC-721 tokens for ETH. Amounts are shown per order.'}</p>
    <form onSubmit={e=>{e.preventDefault();void verify();}}><label>Base transaction hash <input required value={hash} placeholder="0x…" disabled={busy} onChange={e=>{setHash(e.target.value);setRows([]);setMessage('');setProof('');}} /></label>{' '}
    <button disabled={busy}>{busy?'Checking Base…':mode==='mint'?'Verify mint receipt':'Verify marketplace sale'}</button></form>
    {message && <p role="status">{message}</p>}{proof && <a href={'https://basescan.org/tx/'+proof} target="_blank" rel="noopener noreferrer">View transaction on BaseScan</a>}
    {rows.map((r,i)=><dl key={i} style={{overflowWrap:'anywhere'}}><dt>Collection / token</dt><dd>{r.contract} / {r.token}</dd><dt>Recipient</dt><dd>{r.recipient}</dd>
    {r.seller && <><dt>Seller</dt><dd>{r.seller}{wallet && isAddress(wallet) && isAddressEqual(wallet,r.seller)?' · configured owner wallet':' · external or unattributed'}</dd><dt>Gross sale</dt><dd>{r.amount} ETH</dd><dt>Paid to seller</dt><dd>{r.proceeds} ETH</dd><dt>Royalty</dt><dd>{r.royalty}</dd></>}</dl>)}</div></section>;
}
