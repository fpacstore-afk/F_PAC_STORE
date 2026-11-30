import React, { useState, useEffect } from 'react';
import { 
  Activity, RefreshCw, Smartphone, Mail, Zap
} from 'lucide-react';
import toast from 'react-hot-toast';
import { cn } from '../lib/utils';
import { authenticatedFetch } from '../lib/api';

interface AutomationMetric {
  totalAbandoned: number;
  totalRecovered: number;
  recoveryRate: number;
  recoveredValue: number;
  whatsappSentCount: number;
  whatsappStatus: 'CONNECTED' | 'DISCONNECTED';
}

interface LeadItem {
  id: string;
  customer_name: string;
  email: string;
  phone: string;
  cep: string;
  total: number;
  payment_status: string;
  recovery_status: 'pending' | 'abandoned' | 'recovered' | 'failed';
  recovery_attempts: number;
  last_interaction: string;
  created_at?: any;
  cart_items?: any[];
  address?: string;
  number?: string;
  complement?: string;
  neighborhood?: string;
  city?: string;
  state?: string;
}

interface LogEntry {
  id: string;
  event: string;
  type: 'info' | 'warn' | 'error' | 'success';
  message: string;
  target: string;
  timestamp: string;
}

export function AdminAutomations({ embedded = false }: { embedded?: boolean }) {
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<{ metrics: AutomationMetric; checkouts: LeadItem[]; logs: LogEntry[] } | null>(null);
  const [filterPeriod, setFilterPeriod] = useState<'HOJE' | '7_DIAS' | '30_DIAS' | 'TOTAL'>('TOTAL');
  const [loadError, setLoadError] = useState('');
  const [leadSearch, setLeadSearch] = useState('');
  const [actionLoadingId, setActionLoadingId] = useState<string | null>(null);
  const [cronRunning, setCronRunning] = useState(false);

  const fetchData = async () => {
    try {
      const response = await authenticatedFetch('/api/automation/dashboard');
      if (!response.ok) throw new Error("Failed to load automation dashboard");
      const result = await response.json();
      setData(result);
      setLoadError('');
    } catch (err: any) {
      setLoadError(err.message || 'Não foi possível carregar as automações.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
    // Poll data every 45s for live terminal logs experience
    const interval = setInterval(fetchData, 45000);
    return () => clearInterval(interval);
  }, []);

  const handleManualResend = async (leadId: string) => {
    setActionLoadingId(leadId);
    try {
      const response = await authenticatedFetch('/api/automation/resend', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: leadId })
      });
      const resData = await response.json();
      if (!response.ok) throw new Error(resData.error || "Failed to trigger resend");
      toast.success(resData.message || "Automação disparada!");
      fetchData();
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleForceCronCheck = async () => {
    setCronRunning(true);
    try {
      const response = await authenticatedFetch('/api/checkout/trigger-cron', {
        method: 'POST'
      });
      const resData = await response.json();
      if (!response.ok) throw new Error();
      toast.success(`Check finalizado! Abandonos taggeados: ${resData.results?.marked || 0}`);
      fetchData();
    } catch (err) {
      toast.error("Falha ao rodar verificação forçada.");
    } finally {
      setCronRunning(false);
    }
  };

  // Dynamic filter logic
  const filteredLeads = React.useMemo(() => {
    if (!data?.checkouts) return [];
    
    const now = Date.now();
    const oneDay = 24 * 60 * 60 * 1000;

    return data.checkouts.filter((lead) => {
      const needle = leadSearch.trim().toLocaleLowerCase('pt-BR');
      if (needle && ![lead.customer_name, lead.email, lead.phone, lead.id].some(value => String(value || '').toLocaleLowerCase('pt-BR').includes(needle))) return false;
      let leadTime = now;
      if (lead.last_interaction) {
        leadTime = new Date(lead.last_interaction).getTime();
      }

      const diffMs = now - leadTime;

      switch (filterPeriod) {
        case 'HOJE':
          return diffMs <= oneDay;
        case '7_DIAS':
          return diffMs <= 7 * oneDay;
        case '30_DIAS':
          return diffMs <= 30 * oneDay;
        case 'TOTAL':
        default:
          return true;
      }
    });
  }, [data?.checkouts, filterPeriod, leadSearch]);

  // Calculate dynamic metrics based on filtered leads list
  const filteredMetrics = React.useMemo(() => {
    if (!data) return null;
    
    let totalAbandoned = 0;
    let totalRecovered = 0;
    let recoveredValue = 0;

    filteredLeads.forEach(l => {
      if (l.recovery_status === 'recovered') {
        totalRecovered++;
        recoveredValue += l.total;
      } else {
        totalAbandoned++;
      }
    });

    const totalLeadsCount = totalAbandoned + totalRecovered;
    const recoveryRate = totalLeadsCount > 0 ? (totalRecovered / totalLeadsCount) * 100 : 0;

    return {
      totalAbandoned,
      totalRecovered,
      recoveredValue,
      recoveryRate: Number(recoveryRate.toFixed(1))
    };
  }, [filteredLeads, data]);

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center p-24 text-gray-500 font-bold uppercase tracking-widest text-[10px]">
        <RefreshCw className="animate-spin text-[#eab308] mb-4" size={24} />
         Lendo Central de Automação...
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Cabeçalho próprio é ocultado quando o módulo está dentro de Inteligência & CRM. */}
      {!embedded && <div className="bg-black text-white px-4 md:px-8 py-4 md:py-6 border-b-2 border-[#eab308] relative overflow-hidden">
        <div className="absolute right-0 bottom-0 opacity-10 translate-x-12 translate-y-12 pointer-events-none">
          <Zap size={200} className="text-white" />
        </div>
        
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-4 relative z-10">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="bg-[#eab308] text-black px-2 py-0.5 text-[8px] font-black uppercase tracking-widest font-mono">
                SGC v2.4
              </span>
              <span className="text-gray-400 text-[9px] font-bold uppercase tracking-[0.2em] font-sans">
                • AUTOMAÇÕES E CRM RECOVERY
              </span>
            </div>
            
            <h1 className="text-xl md:text-2xl font-black uppercase tracking-tight italic font-sans">
              AUTOMAÇÕES <span className="text-[#eab308]">& CRM</span>
            </h1>
          </div>

          <div className="flex flex-wrap gap-2">
            <button 
              disabled={cronRunning}
              onClick={handleForceCronCheck}
              className="bg-black text-[#eab308] border border-[#eab308] hover:bg-[#eab308] hover:text-black transition-all px-4 py-2 text-[9px] font-black uppercase tracking-wider flex items-center gap-1.5 cursor-pointer"
            >
              <Activity size={13} className={cn(cronRunning && "animate-pulse")} />
              {cronRunning ? "Analisando..." : "Varredura (1h)"}
            </button>
            <button 
              onClick={fetchData}
              className="bg-[#eab308] text-black hover:bg-white transition-all px-4 py-2 text-[9px] font-black uppercase tracking-wider flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw size={13} /> Atualizar
            </button>
          </div>
        </div>
      </div>}

      <div className="flex flex-col gap-3 border border-black/10 bg-white p-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-[9px] font-black uppercase tracking-widest text-black">Recuperação comercial</p>
          <p className="mt-1 text-[10px] text-black/50">Métricas calculadas sobre o mesmo período da lista abaixo.</p>
        </div>
        <div className="flex flex-wrap gap-1" aria-label="Período das automações">
          {(['HOJE', '7_DIAS', '30_DIAS', 'TOTAL'] as const).map(period => (
            <button key={period} type="button" onClick={() => setFilterPeriod(period)} className={cn('min-h-9 px-3 text-[9px] font-black uppercase tracking-wider', filterPeriod === period ? 'bg-black text-[#eab308]' : 'bg-black/5 text-black/55 hover:text-black')}>
              {{ HOJE: 'Hoje', '7_DIAS': '7 dias', '30_DIAS': '30 dias', TOTAL: 'Tudo' }[period]}
            </button>
          ))}
        </div>
      </div>

      {loadError && (
        <div className="flex flex-col gap-3 border border-red-200 bg-red-50 p-4 text-xs text-red-800 sm:flex-row sm:items-center sm:justify-between">
          <span>{loadError}</span>
          <button type="button" onClick={fetchData} className="font-black uppercase underline">Tentar novamente</button>
        </div>
      )}

      {/* 2. INDICATOR CARDS */}
      <div className="max-w-7xl mx-auto px-4 md:px-8 -translate-y-3 relative z-20">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div className="bg-white border border-black/10 p-3 shadow-sm hover:shadow transition-shadow flex items-center justify-between">
            <div>
              <span className="text-[8px] font-black uppercase tracking-widest text-rose-500 block font-sans">Abandonados</span>
              <span className="text-xl font-black font-mono tracking-tight mt-0.5 block text-rose-600">{filteredMetrics?.totalAbandoned || 0}</span>
            </div>
            <span className="text-[8px] text-rose-700 bg-rose-50 px-1.5 py-0.5 rounded-sm font-black font-sans uppercase">Sacolas</span>
          </div>

          <div className="bg-white border border-black/10 p-3 shadow-sm hover:shadow transition-shadow flex items-center justify-between">
            <div>
              <span className="text-[8px] font-black uppercase tracking-widest text-emerald-600 block font-sans">Recuperados</span>
              <span className="text-xl font-black font-mono tracking-tight mt-0.5 block text-emerald-700">{filteredMetrics?.totalRecovered || 0}</span>
            </div>
            <span className="text-[8px] text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded-sm font-black font-sans uppercase font-mono">R$ {filteredMetrics?.recoveredValue.toFixed(2) || '0.00'}</span>
          </div>

          <div className="bg-white border border-black/10 p-3 shadow-sm hover:shadow transition-shadow flex items-center justify-between">
            <div>
              <span className="text-[8px] font-black uppercase tracking-widest text-amber-500 block font-sans">Taxa Recuperação</span>
              <span className="text-xl font-black font-mono tracking-tight mt-0.5 block text-amber-600">{filteredMetrics?.recoveryRate || 0}%</span>
            </div>
            <span className="text-[8px] text-amber-800 bg-amber-50 px-1.5 py-0.5 rounded-sm font-black font-sans uppercase">Taxa</span>
          </div>

          <div className="bg-white border border-black/10 p-3 shadow-sm hover:shadow transition-shadow flex items-center justify-between">
            <div>
              <span className="text-[8px] font-black uppercase tracking-widest text-blue-600 block font-sans">WhatsApp API</span>
              <span className="text-sm font-black font-mono tracking-tight mt-0.5 block text-blue-700 uppercase">
                {data?.metrics.whatsappStatus === 'CONNECTED' ? '● ONLINE' : '● SIMULADOR'}
              </span>
            </div>
            <span className="text-[8px] text-blue-700 bg-blue-50 px-1.5 py-0.5 rounded-sm font-black font-sans uppercase">Status</span>
          </div>
        </div>
      </div>

      {/* Table Section */}
      <div className="bg-white border">
        <div className="p-4 border-b border-black/[0.06] flex flex-wrap items-center justify-between gap-3 bg-gray-50/50">
          <h3 className="text-xs font-black uppercase tracking-widest">Controle de Leads de Sacola</h3>
          <span className="text-[8px] font-bold text-gray-400 uppercase tracking-widest">
            Exibindo {filteredLeads.length} leads
          </span>
          <input type="search" aria-label="Buscar cliente no CRM" value={leadSearch} onChange={event => setLeadSearch(event.target.value)} placeholder="Buscar cliente, telefone ou e-mail" className="min-h-11 w-full max-w-sm border border-black/20 bg-white px-3 text-xs" />
        </div>
        
        {filteredLeads.length === 0 ? (
          <div className="p-16 text-center text-[10px] font-bold uppercase tracking-widest text-gray-400">
             Nenhum lead de abandono registrado para o período.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-black/[0.06] bg-gray-50 text-gray-400 text-[9px] uppercase tracking-widest font-black">
                  <th className="p-4">Cliente</th>
                  <th className="p-4">Contato / CEP</th>
                  <th className="p-4">Itens Sacola</th>
                  <th className="p-4">Valor Total</th>
                  <th className="p-4">Status</th>
                  <th className="p-4">Interações</th>
                  <th className="p-4 text-right">Ação</th>
                </tr>
              </thead>
              <tbody>
                {filteredLeads.map((lead) => {
                  const statusColors = {
                    pending: 'bg-yellow-50 text-yellow-700 border-yellow-200',
                    abandoned: 'bg-red-50 text-red-700 border-red-200',
                    recovered: 'bg-green-50 text-green-700 border-green-200',
                    failed: 'bg-gray-100 text-gray-600 border-gray-300'
                  };

                  return (
                    <tr key={lead.id} className="border-b border-black/[0.03] hover:bg-black/[0.01] transition-colors">
                      <td className="p-4">
                        <div className="font-extrabold uppercase text-xs text-black">{lead.customer_name}</div>
                        <div className="text-[9px] text-gray-400 font-bold mt-0.5">
                          Iniciou: {lead.created_at ? (lead.created_at.toDate ? lead.created_at.toDate().toLocaleString('pt-BR') : new Date(lead.created_at).toLocaleString('pt-BR')) : new Date(lead.last_interaction).toLocaleString('pt-BR')}
                        </div>
                      </td>
                      
                      <td className="p-4">
                        <div className="font-medium text-xs flex items-center gap-1.5"><Mail size={11} className="text-gray-400" /> {lead.email || 'Não informado'}</div>
                        <div className="font-medium text-xs flex items-center gap-1.5 mt-1"><Smartphone size={11} className="text-gray-400" /> {lead.phone || 'Não informado'}</div>
                        <div className="text-[9px] font-black text-gray-400 uppercase tracking-wider mt-1">CEP: {lead.cep || 'Pend'}</div>
                      </td>

                      <td className="p-4 max-w-[200px]">
                        <div className="space-y-1">
                          {lead.cart_items?.map((item: any, i: number) => (
                            <div key={i} className="text-[10px] text-gray-600 truncate font-bold uppercase">
                              {item.quantity}x {item.name} {item.size ? `(${item.size})` : ''}
                            </div>
                          ))}
                        </div>
                      </td>

                      <td className="p-4 font-black text-black text-xs">
                        R$ {Number(lead.total || 0).toFixed(2)}
                      </td>

                      <td className="p-4">
                        <span className={cn(
                          "px-2 py-1 text-[8px] font-black uppercase tracking-widest border shrink-0",
                          statusColors[lead.recovery_status] || 'bg-gray-150 text-gray-500'
                        )}>
                          {lead.recovery_status === 'pending' ? 'Digitando' : lead.recovery_status}
                        </span>
                      </td>

                      <td className="p-4">
                        <div className="text-[10px] font-bold text-gray-600 uppercase">
                          Tentativas: <span className="font-black text-black">{lead.recovery_attempts || 0}</span>
                        </div>
                        <div className="text-[8px] text-gray-400 uppercase font-bold mt-0.5">
                          Int: {new Date(lead.last_interaction).toLocaleTimeString('pt-BR')}
                        </div>
                      </td>

                      <td className="p-4 text-right">
                        {lead.phone?.replace(/\D/g, '').length >= 10 && <a href={`https://wa.me/${lead.phone.replace(/\D/g, '').length <= 11 ? '55' : ''}${lead.phone.replace(/\D/g, '')}`} target="_blank" rel="noopener noreferrer" className="mr-2 inline-block border border-green-700 px-3 py-2 text-[9px] font-black text-green-800">Abrir WhatsApp</a>}
                        <button
                          disabled={actionLoadingId === lead.id || lead.recovery_status === 'recovered'}
                          onClick={() => handleManualResend(lead.id)}
                          className={cn(
                            "px-3 py-2 text-[8px] font-black uppercase tracking-widest hover:bg-[#eab308] hover:text-black transition-all border border-black text-black shrink-0 disabled:border-gray-200 disabled:text-gray-300 disabled:hover:bg-transparent",
                            lead.recovery_status === 'recovered' && "border-green-200 text-green-300 pointer-events-none"
                          )}
                        >
                          {actionLoadingId === lead.id ? 'Disparando...' : 'Reenviar Automação'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Terminal Realtime Logs View */}
      <details className="border border-black/10 bg-white p-4"><summary className="cursor-pointer text-xs font-black uppercase">Histórico de eventos da automação</summary><div className="mt-3 bg-black text-[#5dd39e] p-6 font-mono space-y-4">
        <div className="flex items-center justify-between border-b border-white/10 pb-3">
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-[#5dd39e] animate-pulse"></span>
            <span className="text-[10px] font-extrabold uppercase tracking-widest text-[#5dd39e]">Terminal de Eventos do Robô (Live)</span>
          </div>
          <span className="text-[8px] uppercase tracking-widest text-gray-500 font-bold">Histórico Recente</span>
        </div>

        <div className="max-h-[220px] overflow-y-auto space-y-2 text-xs scrollbar-none scroll-smooth">
          {data?.logs.length === 0 ? (
            <div className="text-gray-500 text-[10px] text-center py-6">
              [AGUARDANDO EVENTOS AUTOMÁTICOS...]
            </div>
          ) : (
            data?.logs.map((log) => {
              const dateStr = new Date(log.timestamp).toLocaleTimeString('pt-BR');
              const logColors = {
                success: 'text-green-400',
                warn: 'text-yellow-400',
                error: 'text-red-400',
                info: 'text-blue-300'
              };

              return (
                <div key={log.id} className="flex gap-2 leading-relaxed">
                  <span className="text-gray-500 shrink-0">[{dateStr}]</span>
                  <span className={cn("font-bold uppercase tracking-wider shrink-0", logColors[log.type])}>
                    [{log.event}]
                  </span>
                  <span className="text-white">{log.message}</span>
                  <span className="text-gray-500 truncate ml-auto">({log.target})</span>
                </div>
              );
            })
          )}
        </div>
      </div></details>
    </div>
  );
}
