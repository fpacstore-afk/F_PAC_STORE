import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Eye, ImageOff, LockKeyhole, RotateCcw, Save, Search, Shirt, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { buildSellableCatalog } from '../../lib/catalogProducts';
import { rackColors, rackMedia, rackPhotos, rackSlot, type RackCatalogProduct, type RackSlot } from '../../lib/virtualRackCatalog';
import { subscribePublicProductSnapshot } from '../../services/publicProducts';
import { StorefrontImage } from '../StorefrontImage';
import { isAdminIdentity } from '../../../shared/adminIdentity';
import './virtualRack.css';

type Choice = { id: string; color: string } | null;
type Draft = Record<RackSlot, Choice>;
type Angle = 'front' | 'back';
const empty: Draft = { top: null, shorts: null, cap: null };
const slots: RackSlot[] = ['top', 'shorts', 'cap'];
const labels: Record<RackSlot, string> = { top: 'Peças de cima', shorts: 'Bermudas', cap: 'Bonés' };
const storageKey = (uid: string) => `fpac:virtual-rack:catalog-v1:${uid}`;
const mediaKey = (uid: string) => `fpac:virtual-rack:media-v1:${uid}`;
type PhotoAssignment = Record<string, { front?: string; back?: string }>;
const normalize = (value: unknown) => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const priceLabel = (product: RackCatalogProduct) => {
  const promotional = Number(product.promotionalPrice);
  const regular = Number(product.price);
  const value = promotional > 0 && promotional < regular ? promotional : regular;
  return value > 0 ? value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) : 'Consulte o preço';
};
const readDraft = (uid: string): Draft => {
  try {
    const parsed = JSON.parse(localStorage.getItem(storageKey(uid)) || '{}');
    return Object.fromEntries(slots.map(slot => {
      const value = parsed[slot];
      return [slot, value && typeof value.id === 'string' && typeof value.color === 'string'
        ? { id: value.id, color: value.color } : null];
    })) as Draft;
  } catch { return { ...empty }; }
};

export default function VirtualRackPrototype() {
  const { user, loading: authLoading } = useAuth();
  const owner = Boolean(user && isAdminIdentity(user) && user.email?.trim().toLowerCase() === 'fpacstore@gmail.com' && user.emailVerified);
  const [products, setProducts] = useState<RackCatalogProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState<Draft>({ ...empty });
  const [activeSlot, setActiveSlot] = useState<RackSlot>('top');
  const [search, setSearch] = useState('');
  const [angle, setAngle] = useState<Angle>('front');
  const [hoverBack, setHoverBack] = useState(false);
  const [saved, setSaved] = useState(true);
  const [status, setStatus] = useState('');
  const [photoAssignments, setPhotoAssignments] = useState<PhotoAssignment>({});
  const galleryRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!owner || !user) return;
    setDraft(readDraft(user.uid));
    try { setPhotoAssignments(JSON.parse(localStorage.getItem(mediaKey(user.uid)) || '{}')); }
    catch { setPhotoAssignments({}); }
    setSaved(true);
    return subscribePublicProductSnapshot(snapshot => {
      setProducts(buildSellableCatalog([], snapshot.docs.map(item => ({ ...item.data(), id: item.id }))) as RackCatalogProduct[]);
      setLoading(false);
      setError('');
    }, () => {
      setError('Não foi possível carregar o catálogo agora. Atualize a página para tentar novamente.');
      setLoading(false);
    });
  }, [owner, user?.uid]);

  useEffect(() => { galleryRef.current?.scrollTo({ left: 0 }); setAngle('front'); setHoverBack(false); }, [activeSlot, search]);

  const byId = useMemo(() => new Map(products.map(product => [product.id, product])), [products]);
  const mediaFor = (product: RackCatalogProduct, color: string) => {
    const original = rackMedia(product, color);
    const photos = rackPhotos(product, color);
    const assigned = photoAssignments[`${product.id}|${normalize(color)}`] || {};
    const front = assigned.front && photos.includes(assigned.front) ? assigned.front : original.front;
    const back = assigned.back && photos.includes(assigned.back) ? assigned.back : original.back;
    return { front, back: back !== front ? back : null };
  };
  const selected = slots.map(slot => ({ slot, choice: draft[slot], product: draft[slot] ? byId.get(draft[slot]!.id) : undefined }));
  const active = selected.find(item => item.slot === activeSlot);
  const activeProduct = active?.product;
  const activeColor = active?.choice?.color || '';
  const activeMedia = activeProduct ? mediaFor(activeProduct, activeColor) : null;
  const activePhotos = activeProduct ? rackPhotos(activeProduct, activeColor) : [];
  const showingBack = Boolean(activeMedia?.back && (angle === 'back' || hoverBack));
  const visible = useMemo(() => products.filter(product => rackSlot(product) === activeSlot &&
    Boolean(rackMedia(product, '').front || rackColors(product).some(color => rackMedia(product, color.name).front)) &&
    normalize([product.name, product.sku, product.description].join(' ')).includes(normalize(search.trim()))), [products, activeSlot, search]);
  const total = selected.reduce((sum, { product }) => {
    if (!product) return sum;
    const regular = Number(product.price);
    const promo = Number(product.promotionalPrice);
    return sum + (promo > 0 && promo < regular ? promo : regular > 0 ? regular : 0);
  }, 0);
  const priced = selected.filter(item => item.product).every(item => Number(item.product?.price) > 0);

  const update = (slot: RackSlot, choice: Choice) => {
    setDraft(previous => ({ ...previous, [slot]: choice }));
    setSaved(false);
    setStatus('');
    setAngle('front');
    setHoverBack(false);
  };
  const choose = (product: RackCatalogProduct) => {
    const current = draft[activeSlot];
    const colors = rackColors(product);
    const color = current?.id === product.id ? current.color : colors.find(item => rackMedia(product, item.name).front)?.name || '';
    update(activeSlot, { id: product.id, color });
  };
  const changeColor = (name: string) => {
    if (activeProduct) update(activeSlot, { id: activeProduct.id, color: name });
  };
  const assignPhoto = (side: Angle, url: string) => {
    if (!activeProduct || !user) return;
    const id = `${activeProduct.id}|${normalize(activeColor)}`;
    const current = photoAssignments[id] || {};
    const next = { ...photoAssignments, [id]: { ...current, [side]: url } };
    setPhotoAssignments(next);
    try {
      localStorage.setItem(mediaKey(user.uid), JSON.stringify(next));
      setStatus(`Foto de ${side === 'front' ? 'frente' : 'costas'} definida para esta peça e cor neste navegador.`);
    } catch { setStatus('A foto foi selecionada nesta sessão, mas não pôde ser salva no navegador.'); }
    setHoverBack(false);
    setAngle(side);
  };
  const save = () => {
    if (!user) return;
    try {
      localStorage.setItem(storageKey(user.uid), JSON.stringify(draft));
      setSaved(true);
      setStatus('Look salvo neste navegador. O catálogo e os pedidos não foram alterados.');
    } catch { setStatus('Não foi possível salvar neste navegador. Suas escolhas continuam nesta sessão.'); }
  };
  const reset = () => {
    setDraft({ ...empty });
    setAngle('front');
    setSaved(false);
    setStatus('Look limpo. Salve para substituir o rascunho anterior.');
  };
  const chooseSlot = (slot: RackSlot) => { setActiveSlot(slot); setSearch(''); };

  if (authLoading) return <p role="status" className="rack-loading">Verificando acesso...</p>;
  if (!owner) return <div className="rack-denied"><LockKeyhole /><h2>Acesso restrito</h2><p>Esta página de teste é exclusiva da conta proprietária.</p></div>;

  return <section className="rack-prototype" aria-labelledby="rack-title">
    <header className="rack-header">
      <div><span className="rack-kicker"><LockKeyhole size={14} /> ESTÚDIO PRIVADO / TESTE</span>
        <h1 id="rack-title">Arara <em>virtual.</em></h1>
        <p>Explore produtos reais do catálogo e monte uma combinação. Esta página não está visível aos clientes.</p></div>
      <button type="button" className="rack-save" onClick={save}><Save size={16} /> Salvar teste</button>
    </header>

    <div className="rack-workspace">
      <div className="rack-main">
        <div className="rack-section-heading"><div><span>01 / EXPLORE O CATÁLOGO</span><h2>Escolha uma peça</h2><p>Selecione o tipo, busque o produto e veja suas fotos cadastradas.</p></div><Shirt aria-hidden="true" /></div>
        <div className="rack-tabs" role="group" aria-label="Tipo de peça">
          {slots.map(slot => <button type="button" key={slot} aria-pressed={activeSlot === slot} onClick={() => chooseSlot(slot)}>{labels[slot]} {draft[slot] && <span aria-label="selecionado">●</span>}</button>)}
        </div>
        <label className="rack-search"><Search size={18} /><span className="sr-only">Buscar produto</span><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Buscar nome, estampa ou código..." />{search && <button type="button" onClick={() => setSearch('')} aria-label="Limpar busca"><X size={16} /></button>}</label>
        {loading ? <p role="status" className="rack-empty">Carregando produtos do catálogo...</p> :
          error ? <p role="alert" className="rack-empty">{error}</p> :
          visible.length === 0 ? <p className="rack-empty">Nenhum produto com foto real encontrado nesta seleção. Confira as fotos cadastradas no catálogo.</p> :
          <><div className="rack-list-head"><strong>{visible.length} {visible.length === 1 ? 'produto' : 'produtos'}</strong><span>Deslize para ver mais →</span></div>
            <div className="rack-gallery-wrap"><button type="button" className="rack-nav" aria-label="Produtos anteriores" onClick={() => galleryRef.current?.scrollBy({ left: -360, behavior: 'smooth' })}><ArrowLeft /></button>
              <div className="rack-gallery" ref={galleryRef}>
                {visible.map(product => {
                  const colors = rackColors(product);
                  const chosen = draft[activeSlot]?.id === product.id;
                  const color = chosen ? draft[activeSlot]?.color || '' : colors.find(item => rackMedia(product, item.name).front)?.name || '';
                  const media = rackMedia(product, color);
                  const photo = media.front || rackMedia(product, '').front;
                  return <button type="button" className="rack-product" key={product.id} aria-pressed={chosen} onClick={() => choose(product)}>
                    <span className="rack-product-photo">{photo ? <StorefrontImage src={photo} sizes="(max-width: 600px) 58vw, 220px" alt={product.name} loading="lazy" /> : <ImageOff />}<span className="rack-product-marker">{chosen ? 'NO LOOK' : 'VER PEÇA'}</span></span>
                    <span className="rack-product-name">{product.name}</span>
                    <span className="rack-product-foot"><span>{color || 'Foto do catálogo'}</span><strong>{priceLabel(product)}</strong></span>
                  </button>;
                })}
              </div><button type="button" className="rack-nav" aria-label="Próximos produtos" onClick={() => galleryRef.current?.scrollBy({ left: 360, behavior: 'smooth' })}><ArrowRight /></button>
            </div></>}

        <div className="rack-section-heading rack-second-heading"><div><span>02 / CONFIRA A PEÇA</span><h2>{activeProduct?.name || 'Sua próxima escolha'}</h2><p>{activeProduct ? 'Cor e vista são controles da peça selecionada.' : 'Escolha um produto acima para ver as fotos e cores disponíveis.'}</p></div></div>
        <div className="rack-showcase">
          <div className="rack-showcase-image" onMouseEnter={() => setHoverBack(true)} onMouseLeave={() => setHoverBack(false)}>
            {activeProduct && activeMedia?.front ? <StorefrontImage key={showingBack ? activeMedia.back || '' : activeMedia.front} className="rack-photo-transition" src={showingBack ? activeMedia.back || activeMedia.front : activeMedia.front} sizes="(max-width: 700px) 90vw, 570px" alt={`${activeProduct.name}, ${activeColor || 'cor padrão'}, ${showingBack ? 'costas' : 'frente'}`} /> : <div className="rack-image-empty"><Shirt size={48} /><span>{activeProduct ? 'Foto desta cor não cadastrada' : 'Selecione uma peça do catálogo'}</span></div>}
            {activeProduct && <span className="rack-angle-label">{showingBack ? 'COSTAS' : 'FRENTE'}</span>}
          </div>
          <div className="rack-showcase-controls">
            <strong>{activeProduct?.name || labels[activeSlot]}</strong>
            {activeProduct && <><span className="rack-showcase-price">{priceLabel(activeProduct)}</span>
              <div className="rack-angle-controls" role="group" aria-label="Vista da peça">
                <button type="button" aria-pressed={angle === 'front'} onClick={() => setAngle('front')}><Eye size={16} /> Frente</button>
                <button type="button" aria-pressed={angle === 'back'} disabled={!activeMedia?.back} onClick={() => { setHoverBack(false); setAngle('back'); }}><RotateCcw size={16} /> Costas</button>
              </div>
              {!activeMedia?.back && <small>Foto das costas ainda não identificada. Se ela já estiver na galeria, selecione-a abaixo.</small>}
              {rackColors(activeProduct).length > 0 && <fieldset className="rack-colors"><legend>Cor de {labels[activeSlot].toLowerCase()}</legend><div>{rackColors(activeProduct).map(color => <button type="button" key={color.name} title={rackMedia(activeProduct, color.name).front ? color.name : `${color.name}: foto não cadastrada`} aria-label={color.name} aria-pressed={activeColor === color.name} disabled={!rackMedia(activeProduct, color.name).front} onClick={() => changeColor(color.name)}><span style={{ background: color.hex }} /></button>)}</div><p>{activeColor || 'Foto geral do produto; cores sem foto ficam indisponíveis nesta prévia.'}</p></fieldset>}
              <button type="button" className="rack-remove" onClick={() => update(activeSlot, null)}><X size={15} /> Retirar do look</button>
            </>}
          </div>
        </div>
        {activeProduct && activePhotos.length > 0 && <div className="rack-photo-setup">
          <div><strong>Organizar fotos desta peça</strong><p>Identifique a frente e as costas entre as fotos da mesma cor. Esta escolha fica só no seu navegador de teste.</p></div>
          <div className="rack-photo-options">{activePhotos.map((url, index) => <div className="rack-photo-option" key={url}>
            <StorefrontImage src={url} sizes="100px" alt={`Foto ${index + 1} de ${activeProduct.name}`} loading="lazy" />
            <button type="button" aria-pressed={activeMedia?.front === url} onClick={() => assignPhoto('front', url)}>Frente</button>
            <button type="button" aria-pressed={activeMedia?.back === url} disabled={activeMedia?.front === url} onClick={() => assignPhoto('back', url)}>Costas</button>
          </div>)}</div>
        </div>}
      </div>

      <aside className="rack-aside">
        <div className="rack-aside-head"><span>03 / SUA COMBINAÇÃO</span><h2>Monte o look</h2><p>Selecione camiseta, bermuda e boné de forma independente.</p></div>
        <div className="rack-look">
          {selected.map(({ slot, choice, product }) => {
            const media = product ? mediaFor(product, choice?.color || '') : null;
            return <div className="rack-look-item" key={slot}>
              <button type="button" className="rack-look-choice" onClick={() => chooseSlot(slot)} aria-pressed={activeSlot === slot}>
                <span className="rack-look-photo">{media?.front && <StorefrontImage src={media.front} sizes="110px" alt="" loading="lazy" />}</span>
                <span><small>{labels[slot]}</small><strong>{product?.name || 'Escolher produto'}</strong>{product && <em>{choice?.color || 'Foto padrão'} · {priceLabel(product)}</em>}</span>
              </button>
              {product && <button type="button" className="rack-look-remove" onClick={() => update(slot, null)} aria-label={`Retirar ${product.name}`}><X size={16} /></button>}
            </div>;
          })}
        </div>
        <div className="rack-total"><span>{selected.filter(item => item.product).length} peças no look</span><strong>{priced && total > 0 ? total.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) : 'Preço conforme catálogo'}</strong></div>
        <p className="rack-media-note">As fotos e preços vêm do catálogo. A escolha de frente e costas fica salva somente neste navegador. Uma peça realmente pendurada exige fotos recortadas da peça com a estampa e cabide em ambas as vistas; a arara mantém a foto original até receber esse material.</p>
        <div className="rack-footer"><button type="button" onClick={reset}><RotateCcw size={16} /> Limpar</button><button type="button" onClick={save}><Save size={16} /> Salvar teste</button></div>
        <p className="rack-status" role="status">{status || (saved ? 'Rascunho salvo apenas neste navegador.' : 'Alterações ainda não salvas.')}</p>
      </aside>
    </div>
  </section>;
}
