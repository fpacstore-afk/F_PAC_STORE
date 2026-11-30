import { MfaChallenge } from '../components/MfaChallenge';
import { mfaResolverFromError } from '../lib/authMfa';
import React, { createContext, useContext, useEffect, useState } from 'react';
import { 
  onAuthStateChanged, 
  User, 
  GoogleAuthProvider, 
  OAuthProvider,
  signInWithPopup, 
  signOut,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  validatePassword,
  type MultiFactorResolver,
  updateProfile as updateFirebaseProfile,
  sendEmailVerification,
  reload
} from 'firebase/auth';
import { doc, getDoc, setDoc, onSnapshot } from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import toast from 'react-hot-toast';
import { authErrorCode, authErrorMessage, requestPrivatePasswordReset, profileUpdateFields } from '../lib/authSecurity';
import { getPublicApiUrl } from '../lib/api';

const registerSignupCashback = async (user: User) => {
  const token = await user.getIdToken();
  await fetch(getPublicApiUrl('/api/cashback/wallet'), { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
};

const rememberSignInMethod = (method: 'google' | 'apple' | 'email') => {
  try { window.localStorage.setItem('fpac:last-sign-in-method', method); }
  catch { /* A blocked browser storage must never fail sign-in. */ }
};

export interface UserProfile {
  name: string;
  email: string;
  phone: string;
  phone2?: string;
  cpf: string;
  address: string;
  number: string;
  complement: string;
  neighborhood: string;
  city: string;
  state: string;
  cep: string;
}

interface AuthContextType {
  user: User | null;
  profile: UserProfile | null;
  loading: boolean;
  loginWithGoogle: () => Promise<void>;
  loginWithApple: () => Promise<void>;
  loginWithEmail: (email: string, pass: string) => Promise<void>;
  registerWithEmail: (email: string, pass: string, name: string) => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  sendVerificationEmail: (auditVerifiedAccount?: boolean) => Promise<void>;
  refreshEmailVerification: () => Promise<boolean>;
  logout: () => Promise<void>;
  updateProfile: (data: Partial<UserProfile>) => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [pendingMfa, setPendingMfa] = useState<MultiFactorResolver | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let unsubProfile: (() => void) | null = null;
    let generation = 0;
    let disposed = false;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;

    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      const session = ++generation;
      const isCurrent = () => !disposed && session === generation;
      clearTimeout(timeoutId);
      if (unsubProfile) {
        unsubProfile();
        unsubProfile = null;
      }

      setUser(currentUser);
      setProfile(null);
      if (currentUser) {
        setLoading(true);

        
        // Safety timeout to prevent infinite loading if connection is poor
        timeoutId = setTimeout(() => {
          if (!isCurrent()) return;
          setLoading(false);
          console.warn("Auth initialization timed out (4s). Proceeding anyway.");
        }, 4000);

        try {
          const profileRef = doc(db, 'users', currentUser.uid);
          
          // Initial fetch
          const profileSnap = await getDoc(profileRef);
          if (!isCurrent()) return;
          clearTimeout(timeoutId);

          if (profileSnap.exists()) {
            const data = profileSnap.data();
            const fullProfile: UserProfile = {
              name: data.name || currentUser.displayName || '',
              email: currentUser.email || data.email || '',
              phone: data.phone || '',
              cpf: data.cpf || '',
              address: data.address || '',
              number: data.number || '',
              complement: data.complement || '',
              neighborhood: data.neighborhood || '',
              city: data.city || '',
              state: data.state || '',
              cep: data.cep || ''
            };
            setProfile(fullProfile);
          } else {
            const initialProfile: UserProfile = {
              name: currentUser.displayName || '',
              email: currentUser.email || '',
              phone: '',
              cpf: '',
              address: '',
              number: '',
              complement: '',
              neighborhood: '',
              city: '',
              state: '',
              cep: ''
            };
            await setDoc(profileRef, initialProfile);
            if (!isCurrent()) return;
            setProfile(initialProfile);
          }

          // Real-time listener
          const localUnsub = onSnapshot(profileRef, (doc) => {
            if (isCurrent() && doc.exists()) {
              const data = doc.data();
              setProfile({
                name: data.name || currentUser.displayName || '',
                email: currentUser.email || data.email || '',
                phone: data.phone || '',
                cpf: data.cpf || '',
                address: data.address || '',
                number: data.number || '',
                complement: data.complement || '',
                neighborhood: data.neighborhood || '',
                city: data.city || '',
                state: data.state || '',
                cep: data.cep || ''
              });
            }
          }, (error) => {
            console.warn("Aviso no listener de perfil:", error);
          });
          unsubProfile = localUnsub;
        } catch (error) {
          if (!isCurrent()) return;
          console.warn("Erro/Quota ao carregar perfil, usando dados básicos do Auth:", error);
          if (currentUser) {
            setProfile({
              name: currentUser.displayName || '',
              email: currentUser.email || '',
              phone: '',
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
        } finally {
          if (isCurrent()) { clearTimeout(timeoutId); setLoading(false); }
        }
      } else {
        setProfile(null);
        setLoading(false);
      }
    });

    return () => {
      disposed = true;
      generation++;
      clearTimeout(timeoutId);
      unsubscribe();
      if (unsubProfile) unsubProfile();
    };
  }, []);

  const loginWithGoogle = async () => {
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      const result = await signInWithPopup(auth, provider);
      rememberSignInMethod('google');
      void registerSignupCashback(result.user).catch(() => {});
    } catch (error: any) {
      if (!beginMfa(error)) handleAuthError(error);
    }
  };

  const loginWithApple = async () => {
    try {
      const provider = new OAuthProvider('apple.com');
      provider.addScope('email');
      provider.addScope('name');
      const result = await signInWithPopup(auth, provider);
      rememberSignInMethod('apple');
      void registerSignupCashback(result.user).catch(() => {});
    } catch (error: any) {
      if (!beginMfa(error)) handleAuthError(error);
    }
  };

  const loginWithEmail = async (email: string, pass: string) => {
    try {
      await signInWithEmailAndPassword(auth, email, pass);
      rememberSignInMethod('email');
    } catch (error: any) {
      if (!beginMfa(error)) handleAuthError(error);
    }
  };

  const registerWithEmail = async (email: string, pass: string, name: string) => {
    try {
      const policy = await validatePassword(auth, pass);
      if (!policy.isValid) throw { code: 'auth/password-does-not-meet-requirements' };
      const result = await createUserWithEmailAndPassword(auth, email, pass);
      rememberSignInMethod('email');
      await updateFirebaseProfile(result.user, { displayName: name });
      auth.languageCode = 'pt-BR';
      try { await sendEmailVerification(result.user); }
      catch { toast.error('Conta criada. Reenvie a confirmação do e-mail em Minha conta para liberar o bônus.'); }
      void registerSignupCashback(result.user).catch(() => {});
      
      // The profile creation is handled in the useEffect onAuthStateChanged
    } catch (error: any) {
      handleAuthError(error);
    }
  };

  const resetPassword = async (email: string) => {
    try {
      const notice = await requestPrivatePasswordReset(email, address => sendPasswordResetEmail(auth, address));
      toast.success(notice);
    } catch (error: any) {
      handleAuthError(error);
    }
  };

  const sendVerificationEmail = async (auditVerifiedAccount = false) => {
    if (!auth.currentUser) throw new Error('Entre na sua conta.');
    await reload(auth.currentUser);
    if (auth.currentUser.emailVerified && !auditVerifiedAccount) return;
    if (auditVerifiedAccount && (!auth.currentUser.emailVerified || (auth.currentUser.email || '').toLowerCase() !== 'fpacstore@gmail.com')) throw new Error('Auditoria disponível apenas para a conta da loja já validada.');
    auth.languageCode = 'pt-BR';
    await sendEmailVerification(auth.currentUser);
  };

  const refreshEmailVerification = async () => {
    if (!auth.currentUser) return false;
    await reload(auth.currentUser);
    await auth.currentUser.getIdToken(true);
    setUser(auth.currentUser);
    return auth.currentUser.emailVerified;
  };

  const beginMfa = (error: unknown) => {
    const resolver = mfaResolverFromError(auth, error);
    if (!resolver) return false;
    setPendingMfa(resolver);
    return true;
  };

  const handleAuthError = (error: any) => {
    console.warn('Falha de autenticação:', authErrorCode(error));
    toast.error(authErrorMessage(error));
  };

  const logout = async () => {
    setPendingMfa(null);
    await signOut(auth);
    window.dispatchEvent(new Event('fpac:clear-checkout-details'));
  };

  const updateProfile = async (data: Partial<UserProfile>) => {
    if (!auth.currentUser) throw new Error('Entre na sua conta.');
    if (!await refreshEmailVerification()) throw new Error('Confirme seu e-mail antes de alterar seus dados.');
    const profileRef = doc(db, 'users', auth.currentUser.uid);
    await setDoc(profileRef, { ...profileUpdateFields(data), updatedAt: new Date().toISOString() }, { merge: true });
  };

  return (
    <AuthContext.Provider value={{ 
      user, 
      profile, 
      loading, 
      loginWithGoogle, 
      loginWithApple,
      loginWithEmail, 
      registerWithEmail, 
      resetPassword,
      sendVerificationEmail,
    refreshEmailVerification,
      logout, 
      updateProfile 
    }}>
      {children}
      {pendingMfa && <MfaChallenge resolver={pendingMfa} onComplete={() => setPendingMfa(null)} onCancel={() => setPendingMfa(null)} />}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
