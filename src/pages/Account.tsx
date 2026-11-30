import { AccountSecurity } from '../components/AccountSecurity';
import React, { useState, useEffect } from 'react';
import { useAuth, UserProfile } from '../context/AuthContext';
import { authErrorMessage } from '../lib/authSecurity';
import { ShieldCheck, Loader2, Save, LogOut, User, ChevronRight, Mail, ShoppingBag } from 'lucide-react';
import { useNavigate, Link } from 'react-router-dom';
import { cn } from '../lib/utils';
import { useSearchParams } from 'react-router-dom';
import { CashbackWallet } from '../components/CashbackWallet';

export default function Account() {
  const [searchParams] = useSearchParams();
  const { user, profile, loading, logout, updateProfile, loginWithGoogle, loginWithApple, loginWithEmail, registerWithEmail, resetPassword, sendVerificationEmail, refreshEmailVerification } = useAuth();
  const navigate = useNavigate();
  const [formData, setFormData] = useState<UserProfile | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [authEmail, setAuthEmail] = useState('');
  const [authPass, setAuthPass] = useState('');
  const [authName, setAuthName] = useState('');
  const [authMode, setAuthMode] = useState<'login' | 'register'>(searchParams.get('mode') === 'register' ? 'register' : 'login');
  const [showEmailForm, setShowEmailForm] = useState(searchParams.get('mode') === 'register');
  const lastMethod = (() => {
    try { return window.localStorage.getItem('fpac:last-sign-in-method'); }
    catch { return null; }
  })();
  const [isAuthLoading, setIsAuthLoading] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error', text: string } | null>(null);
  const [verificationBusy, setVerificationBusy] = useState(false);
  const [emailVerified, setEmailVerified] = useState(Boolean(user?.emailVerified));

  useEffect(() => { setEmailVerified(Boolean(user?.emailVerified)); }, [user?.uid, user?.emailVerified]);

  const checkVerification = async () => {
    setVerificationBusy(true);
    try {
      const verified = await refreshEmailVerification();
      setEmailVerified(verified);
      setMessage({ type: verified ? 'success' : 'error', text: verified ? 'E-mail confirmado. Agora você pode atualizar seus dados e usar o bônus.' : 'Ainda não encontramos a confirmação. Abra o link recebido no e-mail e tente novamente.' });
    } catch { setMessage({ type: 'error', text: 'Não foi possível consultar a confirmação agora.' }); }
    finally { setVerificationBusy(false); }
  };

  useEffect(() => {
    if (profile) {
      setFormData({ ...profile });
    } else if (user && !loading) {
      setFormData({
        name: user.displayName || '',
        email: user.email || '',
        phone: '',
        phone2: '',
        cpf: '',
        address: '',
        number: '',
        complement: '',
        neighborhood: '',
        city: '',
        state: '',
        cep: ''
      });
    }
  }, [user, profile, loading]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authEmail || !authPass) {
      alert("Por favor, preencha todos os campos.");
      return;
    }
    setIsAuthLoading(true);
    try {
      if (authMode === 'login') {
        await loginWithEmail(authEmail, authPass);
      } else {
        if (!authName) {
          alert("Por favor, informe seu nome.");
          setIsAuthLoading(false);
          return;
        }
        await registerWithEmail(authEmail, authPass, authName);
      }
    } catch (err) {
      // O erro já é tratado no context, mas garantimos que o loading pare
      console.error("Falha na submissão de autenticação:", err);
    } finally {
      setIsAuthLoading(false);
    }
  };

  if (!loading && !user) {
    return (
      <div className="min-h-screen bg-[#f6f5f0] px-4 pb-20 pt-6 text-[#151515] md:pt-12">
        <div className="mx-auto grid w-full max-w-5xl overflow-hidden rounded-2xl border border-black/10 bg-white shadow-[0_20px_80px_rgba(0,0,0,0.08)] md:grid-cols-[0.9fr_1.1fr]">
          <aside className="hidden min-h-[640px] flex-col justify-between bg-[#111114] p-10 text-white md:flex">
            <Link to="/" className="text-base font-black uppercase tracking-widest text-[#eab308]">F PAC STORE</Link>
            <div>
              <p className="mb-4 text-sm font-bold uppercase tracking-widest text-[#eab308]">Sua identidade continua aqui</p>
              <h2 className="max-w-sm text-5xl font-black uppercase leading-[0.95]">Seu estilo. Seus pedidos. Seu espaço.</h2>
              <p className="mt-7 max-w-sm text-base leading-relaxed text-white/70">Entre para acompanhar compras e manter seus dados de entrega em um só lugar.</p>
            </div>
            <p className="text-sm text-white/60">Não é só roupa. É identidade.</p>
          </aside>
          <main className="px-5 py-8 sm:px-10 sm:py-12">
            <div className="mb-8 flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-gray-500">
              <Link to="/" className="hover:text-black">Início</Link><ChevronRight size={14} /><span className="text-black">Minha conta</span>
            </div>
            <div className="mb-8">
              <div className="mb-4 inline-flex h-12 w-12 items-center justify-center rounded-xl bg-[#eab308]"><ShoppingBag size={24} /></div>
              <h1 className="text-3xl font-black uppercase tracking-tight sm:text-4xl">{authMode === 'register' ? 'Crie sua conta' : 'Bem-vindo de volta'}</h1>
              <p className="mt-3 max-w-md text-base leading-relaxed text-gray-600">
                {authMode === 'register' ? 'Crie sua conta para acompanhar seus pedidos com facilidade.' : 'Acesse seus pedidos e continue de onde parou.'}
              </p>
            </div>
            <div className="space-y-5">
              <div className="flex rounded-lg bg-[#f2f2f2] p-1" role="tablist" aria-label="Acesso à conta">
                <button type="button" role="tab" aria-selected={authMode === 'login'} onClick={() => setAuthMode('login')}
                  className={cn('min-h-11 flex-1 rounded-md px-3 text-sm font-bold', authMode === 'login' ? 'bg-white text-black shadow-sm' : 'text-gray-600')}>Entrar</button>
                <button type="button" role="tab" aria-selected={authMode === 'register'} onClick={() => { setAuthMode('register'); setShowEmailForm(true); }}
                  className={cn('min-h-11 flex-1 rounded-md px-3 text-sm font-bold', authMode === 'register' ? 'bg-white text-black shadow-sm' : 'text-gray-600')}>Criar conta</button>
              </div>
              <div className="space-y-3">
                {import.meta.env.VITE_APPLE_SIGN_IN_ENABLED === 'true' && (
                  <button type="button" onClick={() => loginWithApple()} className="flex min-h-12 w-full items-center justify-center gap-3 rounded-lg bg-black px-5 text-base font-semibold text-white hover:bg-zinc-800">
                    Continuar com Apple {lastMethod === 'apple' && <span className="rounded-full bg-white/20 px-2 py-1 text-xs">Último acesso</span>}
                  </button>
                )}
                <button type="button" onClick={() => loginWithGoogle()} className="flex min-h-12 w-full items-center justify-center gap-3 rounded-lg border border-black/20 bg-white px-5 text-base font-semibold hover:bg-[#f5f5f5]">
                  <span aria-hidden="true" className="text-xl font-bold text-[#4285f4]">G</span> Continuar com Google
                  {lastMethod === 'google' && <span className="rounded-full bg-[#f3e8ba] px-2 py-1 text-xs">Último acesso</span>}
                </button>
              </div>
              <div className="flex items-center gap-3 text-sm text-gray-500"><span className="h-px flex-1 bg-black/10" />ou use seu e-mail<span className="h-px flex-1 bg-black/10" /></div>
              {!showEmailForm && authMode === 'login' && (
                <button type="button" onClick={() => setShowEmailForm(true)} className="flex min-h-12 w-full items-center justify-center gap-2 rounded-lg border border-black/20 text-base font-semibold hover:bg-[#f5f5f5]">
                  <Mail size={18} /> Entrar com e-mail {lastMethod === 'email' && <span className="rounded-full bg-[#f3e8ba] px-2 py-1 text-xs">Último acesso</span>}
                </button>
              )}
              {(showEmailForm || authMode === 'register') && (
                <form onSubmit={handleAuthSubmit} className="space-y-4">
                  {authMode === 'register' && <div>
                    <label htmlFor="auth-name" className="mb-2 block text-sm font-semibold">Nome completo</label>
                    <input id="auth-name" required type="text" autoComplete="name" value={authName} onChange={e => setAuthName(e.target.value)}
                      className="min-h-12 w-full rounded-lg border border-black/20 bg-white p-3 text-base focus:outline-none focus:border-[#eab308]" placeholder="Seu nome" />
                  </div>}
                  <div>
                    <label htmlFor="auth-email" className="mb-2 block text-sm font-semibold">E-mail</label>
                    <input id="auth-email" required type="email" autoComplete="email" value={authEmail} onChange={e => setAuthEmail(e.target.value)}
                      className="min-h-12 w-full rounded-lg border border-black/20 bg-white p-3 text-base focus:outline-none focus:border-[#eab308]" placeholder="seu@email.com" />
                  </div>
                  <div>
                    <label htmlFor="auth-password" className="mb-2 block text-sm font-semibold">Senha</label>
                    <input id="auth-password" required type="password" autoComplete={authMode === 'register' ? 'new-password' : 'current-password'}
                      minLength={authMode === 'register' ? 12 : undefined} value={authPass} onChange={e => setAuthPass(e.target.value)}
                      className="min-h-12 w-full rounded-lg border border-black/20 bg-white p-3 text-base focus:outline-none focus:border-[#eab308]"
                      placeholder={authMode === 'register' ? 'Pelo menos 12 caracteres' : 'Sua senha'} />
                    {authMode === 'register' && <p className="mt-2 text-sm text-gray-600">Use pelo menos 12 caracteres.</p>}
                  </div>
                  {authMode === 'login' && <button type="button" onClick={() => authEmail ? resetPassword(authEmail) : alert('Digite seu e-mail primeiro')}
                    className="ml-auto block min-h-11 text-sm font-semibold text-gray-600 underline hover:text-black">Esqueceu a senha?</button>}
                  <button type="submit" disabled={isAuthLoading}
                    className="flex min-h-12 w-full items-center justify-center gap-2 rounded-lg bg-[#eab308] px-5 text-base font-bold text-black hover:bg-[#f5cc1e] disabled:opacity-50">
                    {isAuthLoading ? <Loader2 className="animate-spin" size={18} /> : authMode === 'login' ? 'Entrar' : 'Criar conta'}
                  </button>
                </form>
              )}
              <p className="text-center text-sm leading-relaxed text-gray-500">Seus pedidos e dados ficam vinculados à sua conta. <Link to="/privacidade" className="font-semibold text-black underline">Privacidade</Link></p>
            </div>
          </main>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="animate-spin text-[#eab308]" size={32} />
      </div>
    );
  }

  if (!formData) return null;

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, value } = e.target;
    setFormData(prev => prev ? ({ ...prev, [name]: value }) : null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setMessage(null);
    try {
      await updateProfile(formData);
      setMessage({ type: 'success', text: 'Dados atualizados com sucesso!' });
    } catch (error) {
      console.error(error);
      setMessage({ type: 'error', text: error instanceof Error ? error.message : 'Erro ao atualizar dados. Tente novamente.' });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-white pt-4 md:pt-6 pb-20 px-4">
      <div className="max-w-2xl mx-auto">
        {/* Breadcrumbs - Desktop Only */}
        <div className="hidden md:flex items-center gap-2 text-[8px] md:text-[9px] text-gray-500 uppercase tracking-widest mb-6">
           <Link to="/" className="hover:text-black">INÍCIO</Link>
           <ChevronRight size={10} />
           <span className="text-[#eab308]">MINHA CONTA</span>
        </div>
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-6 mb-12">
          <div>
            <h1 className="text-3xl font-black uppercase tracking-tighter mb-2">Minha Conta</h1>
            <p className="text-gray-500 text-sm">{user?.email}</p>
          </div>
          <button 
            onClick={() => logout().then(() => navigate('/'))}
            className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-widest text-red-500 hover:text-red-600 transition-colors"
          >
            <LogOut size={14} /> Sair da Conta
          </button>
        </div>

        {!emailVerified && <section className="mb-6 rounded-lg border-2 border-[#eab308] bg-amber-50 p-5" aria-label="Confirmação de e-mail">
          <h2 className="text-lg font-black">Confirme seu e-mail</h2>
          <p className="mt-2 text-sm">Enviamos um link para {user.email}. Confirme o endereço antes de alterar seus dados ou usar o cashback de boas-vindas. Você pode continuar navegando pela loja.</p>
          <div className="mt-4 flex flex-wrap gap-3">
            <button type="button" disabled={verificationBusy} onClick={async () => { setVerificationBusy(true); try { await sendVerificationEmail(); setMessage({ type: 'success', text: 'Enviamos novamente o link de confirmação.' }); } catch (error) { setMessage({ type: 'error', text: authErrorMessage(error) }); } finally { setVerificationBusy(false); } }} className="min-h-11 rounded bg-black px-4 py-2 text-sm font-bold text-white disabled:opacity-50">Reenviar e-mail</button>
            <button type="button" disabled={verificationBusy} onClick={checkVerification} className="min-h-11 rounded border border-black px-4 py-2 text-sm font-bold disabled:opacity-50">Já confirmei; verificar agora</button>
          </div>
        </section>}
        {emailVerified && (user.email || '').toLowerCase() === 'fpacstore@gmail.com' && <section className="mb-6 rounded-lg border border-black/15 p-4 text-sm">
          <h2 className="font-bold">Auditoria do e-mail de cadastro</h2>
          <p className="mt-1">Envie uma única mensagem de verificação para o endereço desta conta e confira o recebimento na caixa de entrada. Não será criada outra conta nem concedido cashback de teste.</p>
          <button type="button" disabled={verificationBusy} onClick={async () => { setVerificationBusy(true); try { await sendVerificationEmail(true); setMessage({ type: 'success', text: 'Solicitação aceita pelo serviço de autenticação. Confira a caixa de entrada e o spam para confirmar a entrega.' }); } catch (error) { setMessage({ type: 'error', text: authErrorMessage(error) }); } finally { setVerificationBusy(false); } }} className="mt-3 min-h-11 rounded border border-black px-4 font-bold disabled:opacity-50">Enviar e-mail de verificação de teste</button>
        </section>}
        {message && <p role={message.type === 'error' ? 'alert' : 'status'} className={`mb-5 rounded p-3 text-sm font-bold ${message.type === 'success' ? 'bg-green-100 text-green-900' : 'bg-red-100 text-red-900'}`}>{message.text}</p>}

        {user && <AccountSecurity key={user.uid} user={user} />}

        <CashbackWallet key={emailVerified ? 'verified' : 'pending'} />

        <div className="bg-black/5 border border-black/10 p-8">
          <div className="flex items-center gap-3 mb-8 pb-4 border-b border-black/5">
            <User size={20} className="text-[#eab308]" />
            <h2 className="font-black uppercase text-sm tracking-widest">Dados de Entrega</h2>
          </div>

          <form onSubmit={handleSubmit} className="space-y-6">
            {!emailVerified && <p className="rounded bg-amber-50 p-3 text-sm" role="status">Você pode conferir os dados. Para salvar alterações, confirme seu e-mail acima.</p>}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="md:col-span-2">
                <label className="block text-[10px] font-bold text-gray-500 uppercase tracking-widest mb-2">Nome Completo</label>
                <input required type="text" name="name" value={formData.name} onChange={handleInputChange} className="w-full bg-white border border-black/10 p-3 text-xs focus:outline-none focus:border-[#eab308]" />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-gray-500 uppercase tracking-widest mb-2">WhatsApp</label>
                <input required type="text" name="phone" value={formData.phone} onChange={handleInputChange} className="w-full bg-white border border-black/10 p-3 text-xs focus:outline-none focus:border-[#eab308]" placeholder="(00) 00000-0000" />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-gray-500 uppercase tracking-widest mb-2">WhatsApp 2 (Opcional)</label>
                <input type="text" name="phone2" value={formData.phone2 || ''} onChange={handleInputChange} className="w-full bg-white border border-black/10 p-3 text-xs focus:outline-none focus:border-[#eab308]" placeholder="(00) 00000-0000" />
              </div>
              <div className="md:col-span-2">
                <label className="block text-[10px] font-bold text-gray-500 uppercase tracking-widest mb-2">CPF</label>
                <input required type="text" name="cpf" value={formData.cpf} onChange={handleInputChange} className="w-full bg-white border border-black/10 p-3 text-xs focus:outline-none focus:border-[#eab308]" />
              </div>
              <div className="md:col-span-2 mt-4 pt-4 border-t border-black/5">
                <label className="block text-[10px] font-bold text-gray-500 uppercase tracking-widest mb-2">CEP</label>
                <input required type="text" name="cep" value={formData.cep} onChange={handleInputChange} className="w-64 bg-white border border-black/10 p-3 text-xs focus:outline-none focus:border-[#eab308]" />
              </div>
              <div className="md:col-span-2">
                <label className="block text-[10px] font-bold text-gray-500 uppercase tracking-widest mb-2">Endereço</label>
                <input required type="text" name="address" value={formData.address} onChange={handleInputChange} className="w-full bg-white border border-black/10 p-3 text-xs focus:outline-none focus:border-[#eab308]" />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-gray-500 uppercase tracking-widest mb-2">Número</label>
                <input required type="text" name="number" value={formData.number} onChange={handleInputChange} className="w-full bg-white border border-black/10 p-3 text-xs focus:outline-none focus:border-[#eab308]" />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-gray-500 uppercase tracking-widest mb-2">Complemento</label>
                <input type="text" name="complement" value={formData.complement} onChange={handleInputChange} className="w-full bg-white border border-black/10 p-3 text-xs focus:outline-none focus:border-[#eab308]" />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-gray-500 uppercase tracking-widest mb-2">Bairro</label>
                <input required type="text" name="neighborhood" value={formData.neighborhood} onChange={handleInputChange} className="w-full bg-white border border-black/10 p-3 text-xs focus:outline-none focus:border-[#eab308]" />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-gray-500 uppercase tracking-widest mb-2">Cidade</label>
                <input required type="text" name="city" value={formData.city} onChange={handleInputChange} className="w-full bg-white border border-black/10 p-3 text-xs focus:outline-none focus:border-[#eab308]" />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-gray-500 uppercase tracking-widest mb-2">Estado</label>
                <input required type="text" name="state" value={formData.state} onChange={handleInputChange} className="w-full bg-white border border-black/10 p-3 text-xs focus:outline-none focus:border-[#eab308]" />
              </div>
            </div>

            <button
              type="submit"
              disabled={isSaving || !emailVerified}
              className="w-full bg-[#eab308] text-black font-black py-5 text-sm uppercase tracking-[0.2em] hover:bg-black hover:text-[#eab308] transition-all flex items-center justify-center gap-2"
            >
              {isSaving ? <Loader2 className="animate-spin" size={18} /> : <><Save size={18} /> Salvar Dados</>}
            </button>
          </form>

          <p className="text-center text-[10px] text-gray-400 mt-8 flex items-center justify-center gap-2">
            <ShieldCheck size={14} /> Seus dados são protegidos por conexão segura e controle de acesso.
          </p>
        </div>
      </div>
    </div>
  );
}
