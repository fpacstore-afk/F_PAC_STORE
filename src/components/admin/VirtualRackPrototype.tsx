import React, { useEffect, useMemo, useRef, useState } from 'react';
import { RotateCcw, Save, Shirt, LockKeyhole, Eye, EyeOff, ArrowLeft, ArrowRight } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { ProductMockupSprite } from '../ProductMockupSprite';
import type { ProductVisualKind } from '../../lib/productPresentation';
import { isAdminIdentity } from '../../../shared/adminIdentity';
import './virtualRack.css';

type Piece = 'top' | 'shorts' | 'cap';
type Color = { name: string; hex: string };
type RackItem = { enabled: boolean; kind: ProductVisualKind; color: Color; name: string; price: string };
type RackDraft = { top: RackItem; shorts: RackItem; cap: RackItem; view: 'front' | 'back' };

const colors: Color[] = [
  { name: 'Preto', hex: '#1c1919' }, { name: 'Off white', hex: '#f8f9f0' },
  { name: 'Bege', hex: '#dbc096' }, { name: 'Verde militar', hex: '#29351d' },
  { name: 'Marrom', hex: '#644619' }, { name: 'Azul marinho', hex: '#06213a' },
];
const models: { kind: ProductVisualKind; name: string }[] = [
  { kind: 'oversized', name: 'Camiseta oversized' },
  { kind: 'traditional', name: 'Camiseta tradicional' },
  { kind: 'cropped', name: 'Cropped' },
  { kind: 'regata', name: 'Regata' },
  { kind: 'hoodie', name: 'Moletom' },
];
const initial: RackDraft = {
  top: { enabled: true, kind: 'oversized', color: colors[0], name: 'Camiseta oversized', price: '' },
  shorts: { enabled: true, kind: 'shorts', color: colors[0], name: 'Bermuda', price: '' },
  cap: { enabled: false, kind: 'cap', color: colors[0], name: 'Boné', price: '' },
  view: 'front',
};

const storageKey = (uid: string) => `fpac:virtual-rack:prototype:${uid}`;
const parseDraft = (value: string | null): RackDraft => {
  if (!value) return initial;
  try {
    const candidate = JSON.parse(value);
    const validItem = (item: any) => item && typeof item.enabled === 'boolean' &&
      typeof item.name === 'string' && typeof item.price === 'string' &&
      colors.some(color => color.name === item.color?.name) &&
      ['oversized', 'traditional', 'cropped', 'regata', 'hoodie', 'shorts', 'cap'].includes(item.kind);
    if (!validItem(candidate.top) || !validItem(candidate.shorts) || !validItem(candidate.cap)) return initial;
    if (!models.some(model => model.kind === candidate.top.kind) || candidate.shorts.kind !== 'shorts' || candidate.cap.kind !== 'cap') return initial;
    return { top: candidate.top, shorts: candidate.shorts, cap: candidate.cap, view: candidate.view === 'back' ? 'back' : 'front' };
  } catch { return initial; }
};

const money = (value: string) => {
  const number = Number(value.replace(',', '.'));
  return Number.isFinite(number) && number >= 0 ? number : 0;
};

type GalleryItem = { kind: ProductVisualKind; name: string; piece: Piece };
const galleryItems: GalleryItem[] = [
  ...models.map(model => ({ ...model, piece: 'top' as Piece })),
  { kind: 'shorts', name: 'Bermuda', piece: 'shorts' },
  { kind: 'cap', name: 'Boné', piece: 'cap' },
];

function GalleryCard({ item, index, color, selected, onSelect }: {
  item: GalleryItem; index: number; color: Color; selected: boolean; onSelect: () => void;
}) {
  const [flipped, setFlipped] = useState(false);
  return <article className={`rack-gallery-card ${flipped ? 'is-flipped' : ''} ${selected ? 'is-selected' : ''}`}
    style={{ animationDelay: `${index * 65}ms` }}>
    <svg className="rack-gallery-hanger" viewBox="0 0 160 100" aria-hidden="true">
      <path d="M78 32c-9-3-10-15-2-20 8-5 19 1 18 10-1 5-4 8-9 11v8" />
      <path d="M80 40 12 78c-8 5-4 12 5 12h126c9 0 13-7 5-12L80 40Z" />
      <path d="M18 85h124" />
    </svg>
    <div className="rack-gallery-image" role="img" aria-label={`${item.name}, ${color.name}. Frente inicialmente; costas ao passar o mouse ou tocar em Ver costas.`}>
      <ProductMockupSprite kind={item.kind} tone={color.hex} view="front" className="rack-gallery-face rack-gallery-front" />
      <ProductMockupSprite kind={item.kind} tone={color.hex} view="back" className="rack-gallery-face rack-gallery-back" />
      <span className="rack-gallery-angle rack-gallery-angle-front">FRENTE</span>
      <span className="rack-gallery-angle rack-gallery-angle-back">COSTAS</span>
    </div>
    <div className="rack-gallery-meta">
      <span>{String(index + 1).padStart(2, '0')} / {item.piece === 'top' ? 'PEÇA DE CIMA' : item.piece === 'shorts' ? 'INFERIOR' : 'ACESSÓRIO'}</span>
      <strong>{item.name}</strong><small>{color.name}</small>
      <div className="rack-gallery-actions">
        <button type="button" className="rack-flip-button" onClick={() => setFlipped(value => !value)}
          aria-label={`${flipped ? 'Ver frente' : 'Ver costas'} de ${item.name} ${color.name}`}>{flipped ? 'Ver frente' : 'Ver costas'}</button>
        <button type="button" className="rack-select-button" aria-pressed={selected} onClick={onSelect}>
          {selected ? '✓ No look' : '+ Usar no look'}
        </button>
      </div>
    </div>
  </article>;
}

export default function VirtualRackPrototype() {
  const { user, loading } = useAuth();
  const owner = Boolean(user && isAdminIdentity(user) && user.email?.trim().toLowerCase() === 'fpacstore@gmail.com' && user.emailVerified);
  const [draft, setDraft] = useState<RackDraft>(initial);
  const [saved, setSaved] = useState(true);
  const [message, setMessage] = useState('');
  const [selectedKind, setSelectedKind] = useState<ProductVisualKind>('oversized');
  const galleryRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!owner || !user) return;
    try {
      const nextDraft = parseDraft(localStorage.getItem(storageKey(user.uid)));
      setDraft(nextDraft);
      setSelectedKind(nextDraft.top.kind);
    }
    catch { setDraft(initial); }
    setSaved(true);
  }, [owner, user?.uid]);

  useEffect(() => { galleryRef.current?.scrollTo({ left: 0, behavior: 'smooth' }); }, [selectedKind]);

  const update = (piece: Piece, changes: Partial<RackItem>) => {
    setDraft(previous => ({ ...previous, [piece]: { ...previous[piece], ...changes } }));
    setSaved(false);
    setMessage('');
  };
  const setView = (view: RackDraft['view']) => {
    setDraft(previous => ({ ...previous, view }));
    setSaved(false);
    setMessage('');
  };
  const preset = (name: 'duo' | 'trio' | 'solo') => {
    setDraft(previous => ({ ...previous,
      top: { ...previous.top, enabled: true },
      shorts: { ...previous.shorts, enabled: name !== 'solo' },
      cap: { ...previous.cap, enabled: name === 'trio' },
    }));
    setSaved(false);
    setMessage('');
  };
  const save = () => {
    if (!user) return;
    try {
      localStorage.setItem(storageKey(user.uid), JSON.stringify(draft));
      setSaved(true);
      setMessage('Rascunho salvo neste navegador. Nenhum produto ou pedido foi alterado.');
    } catch { setMessage('Não foi possível salvar neste navegador. As escolhas continuam abertas nesta sessão.'); }
  };
  const reset = () => {
    setDraft(initial);
    setSelectedKind(initial.top.kind);
    setSaved(false);
    setMessage('Combinação inicial restaurada. Salve para substituir seu rascunho neste navegador.');
  };
  const active = useMemo(() => (['top', 'shorts', 'cap'] as Piece[]).filter(piece => draft[piece].enabled), [draft]);
  const hasAllPrices = active.every(piece => draft[piece].price.trim() !== '');
  const total = active.reduce((sum, piece) => sum + money(draft[piece].price), 0);
  const selectedModel = galleryItems.find(item => item.kind === selectedKind) || galleryItems[0];

  if (loading) return <p role="status" className="p-10 text-center">Verificando acesso à arara virtual...</p>;
  if (!owner) return <div className="rack-denied"><LockKeyhole aria-hidden="true" /><h2>Acesso restrito</h2><p>Esta página de teste está disponível apenas para a conta proprietária da F PAC STORE.</p></div>;

  return <section className="rack-prototype" aria-labelledby="rack-title">
    <header className="rack-header">
      <div><span className="rack-kicker"><LockKeyhole size={15} /> LABORATÓRIO PRIVADO · PROTÓTIPO</span>
        <h1 id="rack-title">Arara <em>virtual.</em></h1>
        <p>Monte e teste combinações com as imagens de referência da F PAC. Esta prévia não está visível aos clientes.</p>
      </div>
      <div className="rack-header-actions"><span className="rack-private">● Somente gestão</span><button type="button" onClick={save}><Save size={17} /> Salvar rascunho</button></div>
    </header>

    <div className="rack-layout">
      <div className="rack-stage" aria-label="Arara virtual de modelos">
        <div className="rack-stage-top"><span>F PAC / LOOK STUDIO</span><span>PRÉVIA ILUSTRATIVA</span></div>
        <div className="rack-stage-intro"><div><span>01 / EXPLORE</span><h2>Veja a frente. <em>Descubra as costas.</em></h2>
          <p>Escolha uma peça abaixo e explore suas cores. Passe o mouse para virar ou toque em "Ver costas".</p></div>
          <div className="rack-gallery-nav" role="group" aria-label="Navegar pela arara">
            <button type="button" aria-label="Peças anteriores" onClick={() => galleryRef.current?.scrollBy({ left: -280, behavior: 'smooth' })}><ArrowLeft size={19} /></button>
            <button type="button" aria-label="Próximas peças" onClick={() => galleryRef.current?.scrollBy({ left: 280, behavior: 'smooth' })}><ArrowRight size={19} /></button>
          </div>
        </div>
        <div className="rack-rail" aria-hidden="true" />
        <div className="rack-gallery" ref={galleryRef} aria-label={`Variações de cor de ${selectedModel.name}`}>
          {colors.map((color, index) => <GalleryCard key={`${selectedKind}-${color.name}`} item={selectedModel} index={index}
            color={color}
            selected={draft[selectedModel.piece].enabled && draft[selectedModel.piece].kind === selectedKind && draft[selectedModel.piece].color.name === color.name}
            onSelect={() => {
              update(selectedModel.piece, { kind: selectedKind, name: selectedModel.name, color, enabled: true });
            }} />)}
        </div>
        <div className="rack-stage-bottom"><span>DESLIZE PARA VER MAIS CORES →</span><span>F PAC STORE ©</span></div>
        <div className="rack-product-picker">
          <strong>02 / ESCOLHA A PEÇA</strong>
          <div className="rack-product-options" role="group" aria-label="Produto exibido na arara">
            {galleryItems.map(item => <button type="button" key={item.kind}
              aria-pressed={selectedKind === item.kind} onClick={() => setSelectedKind(item.kind)}>{item.name}</button>)}
          </div>
          <fieldset className="rack-picker-colors"><legend>Cor de {selectedModel.name} no look</legend>
            <div>{colors.map(color => <button key={color.name} type="button"
              aria-label={`${selectedModel.name}: ${color.name}`}
              aria-pressed={draft[selectedModel.piece].kind === selectedKind && draft[selectedModel.piece].color.name === color.name && draft[selectedModel.piece].enabled}
              title={color.name} onClick={() => update(selectedModel.piece, { kind: selectedKind, name: selectedModel.name, color, enabled: true })}
              style={{ background: color.hex }} />)}</div>
          </fieldset>
          <p>Cada cor altera apenas esta peça. Camiseta, bermuda e boné mantêm escolhas independentes.</p>
        </div>
      </div>

      <aside className="rack-panel" aria-label="Controles da arara virtual">
        <div className="rack-panel-head"><span>ESTÚDIO DE COMBINAÇÕES</span><h2>Monte o look</h2><p>Experimente modelos, cores e itens antes de lançar esta experiência para a loja.</p></div>
        <div className="rack-presets" role="group" aria-label="Combinações rápidas">
          <button type="button" onClick={() => preset('solo')} aria-pressed={active.length === 1}>Só blusa</button>
          <button type="button" onClick={() => preset('duo')} aria-pressed={draft.shorts.enabled && !draft.cap.enabled}>Blusa + bermuda</button>
          <button type="button" onClick={() => preset('trio')} aria-pressed={draft.shorts.enabled && draft.cap.enabled}>Look completo</button>
        </div>
        <div className="rack-view" role="group" aria-label="Ângulo de visualização">
          <button type="button" onClick={() => setView('front')} aria-pressed={draft.view === 'front'}><Eye size={16} /> Frente</button>
          <button type="button" onClick={() => setView('back')} aria-pressed={draft.view === 'back'}><EyeOff size={16} /> Costas</button>
        </div>

        <div className="rack-composition" aria-label="Look selecionado">
          <strong>SEU LOOK EM TESTE</strong>
          <div className="rack-composition-pieces">
            {active.map(piece => <button type="button" key={piece} className="rack-composition-piece"
              aria-pressed={selectedKind === draft[piece].kind} onClick={() => setSelectedKind(draft[piece].kind)}>
              <ProductMockupSprite kind={draft[piece].kind} tone={draft[piece].color.hex} view={draft.view}
                className="rack-composition-image" label={`${draft[piece].name}, vista ${draft.view === 'front' ? 'frontal' : 'traseira'}`} />
              <span>{draft[piece].name}</span>
            </button>)}
          </div>
        </div>

        {(['top', 'shorts', 'cap'] as Piece[]).map((piece, index) => <div className="rack-editor" key={piece}>
          <div className="rack-editor-title"><span>{String(index + 1).padStart(2, '0')}</span><h3>{piece === 'top' ? 'Peça de cima' : piece === 'shorts' ? 'Bermuda' : 'Boné'}</h3>
            {piece !== 'top' && <label className="rack-switch"><input type="checkbox" checked={draft[piece].enabled} onChange={event => update(piece, { enabled: event.target.checked })} /> Incluir</label>}
          </div>
          {(piece === 'top' || draft[piece].enabled) && <div className="rack-editor-body">
            {piece === 'top' && <label>Modelo<select value={draft.top.kind} onChange={event => {
              const kind = event.target.value as ProductVisualKind;
              update('top', { kind, name: models.find(model => model.kind === kind)?.name || '' });
              setSelectedKind(kind);
            }}>{models.map(model => <option value={model.kind} key={model.kind}>{model.name}</option>)}</select></label>}
            <label>Nome para este teste<input maxLength={60} value={draft[piece].name} onChange={event => update(piece, { name: event.target.value })} /></label>
            <fieldset className="rack-colors"><legend>Cor da peça</legend><div>{colors.map(color => <button key={color.name} type="button" className={draft[piece].color.name === color.name ? 'selected' : ''} aria-label={`${piece}: ${color.name}`} aria-pressed={draft[piece].color.name === color.name} title={color.name} onClick={() => update(piece, { color })}><span style={{ background: color.hex }} /></button>)}</div><small>{draft[piece].color.name}</small></fieldset>
            <label>Preço ilustrativo (opcional)<span className="rack-price-field"><span>R$</span><input type="text" inputMode="decimal" placeholder="Deixar em branco" value={draft[piece].price} onChange={event => update(piece, { price: event.target.value.replace(/[^\d,.]/g, '').slice(0, 12) })} /></span></label>
          </div>}
        </div>)}

        <div className="rack-total"><span>{active.map(piece => draft[piece].name || 'Peça').join(' + ')} · {active.length} {active.length === 1 ? 'peça selecionada' : 'peças selecionadas'}</span><strong>{hasAllPrices ? total.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) : 'Preço a definir'}</strong></div>
        <p className="rack-note"><Shirt size={16} /> Fotos genéricas de referência. Cor simulada digitalmente; preço, estoque e disponibilidade ainda não estão conectados ao catálogo.</p>
        <div className="rack-footer"><button type="button" onClick={reset}><RotateCcw size={16} /> Reiniciar</button><button type="button" onClick={save}><Save size={16} /> Salvar teste</button></div>
        <p role="status" className="rack-status">{message || (saved ? 'Rascunho salvo localmente neste navegador.' : 'Alterações ainda não salvas.')}</p>
      </aside>
    </div>
  </section>;
}
