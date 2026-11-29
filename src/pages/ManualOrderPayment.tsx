import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { getPublicApiUrl } from '../lib/api';

type Pix = { qrCode: string; qrCodeBase64: string; ticketUrl: string; status: string; id: string };
type Summary = { orderId: string; customerName: string; total: number; paid: number; payable: boolean; email: string; pix: Pix | null; items: { name: string; quantity: number; color: string; size: string }[] };
const money = (value: number) => Number(value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export default function ManualOrderPayment() {
  const { orderId = '' } = useParams();
  const [params] = useSearchParams();
  const token = params.get('token') || '';
  const [summary, setSummary] = useState<Summary | null>(null);
  const [pix, setPix] = useState<Pix | null>(null);
  const [email, setEmail] = useState('');
  const [cpf, setCpf] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!/^MANUAL-[a-zA-Z0-9_-]{1,150}$/.test(orderId) || !/^[a-f0-9]{64}$/.test(token)) { setError('Link inválido. Solicite outro à loja.'); return; }
    let active = true;
    const refresh = async () => {
      try {
        const response = await fetch(getPublicApiUrl(`/api/manual-payment/${encodeURIComponent(orderId)}?token=${encodeURIComponent(token)}`), { cache: 'no-store' });
        const data = await response.json();
        if (!response.ok) throw new Error(data.message || 'Link indisponível.');
        if (active) { setSummary(data); setPix(data.pix || null); setEmail(previous => previous || data.email || ''); setError(''); }
      } catch (reason: any) { if (active) setError(reason.message || 'Não foi possível consultar o pedido.'); }
    };
    void refresh();
    const timer = window.setInterval(refresh, 15000);
    return () => { active = false; window.clearInterval(timer); };
  }, [orderId, token]);

  const createPix = async () => {
    setBusy(true); setError('');
    try {
      const response = await fetch(getPublicApiUrl(`/api/manual-payment/${encodeURIComponent(orderId)}/pix`), {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store',
        body: JSON.stringify({ token, email, cpf })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || 'Não foi possível iniciar o Pix.');
      setPix(data);
    } catch (reason: any) { setError(reason.message || 'Não foi possível iniciar o Pix.'); }
    finally { setBusy(false); }
  };

  return <main className="mx-auto min-h-[70vh] max-w-2xl space-y-5 px-4 py-10 text-black">
    <div className="border-b-4 border-[#eab308] bg-black p-6 text-white">
      <p className="text-xs font-black uppercase tracking-widest text-[#eab308]">F PAC STORE · Pagamento seguro</p>
      <h1 className="mt-2 text-2xl font-black">Pagar pedido manual</h1>
      <p className="mt-2 text-sm">Confira o pedido e pague por Pix. A confirmação aparecerá aqui e na loja.</p>
    </div>
    {error && <p role="alert" className="border border-red-300 bg-red-50 p-4 text-sm text-red-800">{error}</p>}
    {!summary ? !error && <p role="status">Carregando pedido…</p> : <section className="space-y-4 border border-black/10 bg-white p-5">
      <div className="flex flex-wrap justify-between gap-2"><div><p className="text-xs text-gray-600">Pedido #{summary.orderId}</p><h2 className="font-black">{summary.customerName}</h2></div><strong className="text-xl">{money(summary.total)}</strong></div>
      <ul className="divide-y border-y">{summary.items.map((item, index) => <li key={index} className="py-2 text-sm">{item.quantity}× {item.name} · {item.color} {item.size}</li>)}</ul>
      {!summary.payable ? <p role="status" className="border border-green-300 bg-green-50 p-4 font-bold">{summary.paid > 0 ? 'Pagamento registrado. Obrigado!' : 'Este pedido não está disponível para pagamento online.'}</p> : <>
        <label className="block text-sm font-bold">E-mail para o comprovante<input type="email" value={email} onChange={event => setEmail(event.target.value)} required className="mt-1 min-h-11 w-full border border-black/20 px-3" /></label>
        <label className="block text-sm font-bold">CPF do pagador (opcional)<input inputMode="numeric" value={cpf} onChange={event => setCpf(event.target.value)} className="mt-1 min-h-11 w-full border border-black/20 px-3" /></label>
        {!pix && <button type="button" disabled={busy} onClick={() => void createPix()} className="min-h-12 w-full bg-black p-3 font-black text-[#eab308] disabled:opacity-50">{busy ? 'Gerando Pix…' : `Gerar Pix de ${money(summary.total)}`}</button>}
        {pix && <div className="space-y-3 border border-[#eab308] bg-amber-50 p-4">
          <h3 className="font-black">Pague pelo aplicativo do seu banco</h3>
          {pix.qrCodeBase64 && <img src={`data:image/png;base64,${pix.qrCodeBase64}`} alt="QR Code Pix do pedido" className="mx-auto w-48 bg-white p-2" />}
          <p className="text-sm">Escaneie o QR Code ou copie o código Pix abaixo. Aguarde a confirmação automática antes de sair.</p>
          <textarea readOnly value={pix.qrCode} aria-label="Código Pix copia e cola" className="h-24 w-full border bg-white p-2 text-xs" onFocus={event => event.currentTarget.select()} />
          <button type="button" onClick={() => void navigator.clipboard.writeText(pix.qrCode).then(() => setCopied(true))} className="min-h-11 bg-[#eab308] px-4 font-black">{copied ? 'Código copiado' : 'Copiar código Pix'}</button>
          {pix.ticketUrl && <a href={pix.ticketUrl} target="_blank" rel="noopener noreferrer" className="ml-3 text-sm font-bold underline">Abrir no Mercado Pago</a>}
        </div>}
      </>}
    </section>}
    <Link to="/" className="inline-block text-sm underline">Voltar à loja</Link>
  </main>;
}
