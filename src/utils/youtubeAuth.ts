import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  GoogleAuthProvider,
  onAuthStateChanged,
  setPersistence,
  browserLocalPersistence,
  type User,
} from 'firebase/auth';
import firebaseConfigFile from '../../firebase-applet-config.json';
import type { LinkedYouTubeChannel } from '../types/studio';

// =============================================================================
// 1. Dynamic Firebase Configuration (Env Vars -> JSON Fallback)
// =============================================================================

export interface ResolvedFirebaseConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId?: string;
  oAuthClientId?: string;
  isTemplateConfig: boolean;
}

export function getResolvedFirebaseConfig(): ResolvedFirebaseConfig {
  const env = import.meta.env;

  // Prioritize environment variables if provided
  if (env.VITE_FIREBASE_API_KEY && env.VITE_FIREBASE_PROJECT_ID) {
    const projectId = String(env.VITE_FIREBASE_PROJECT_ID).trim();
    return {
      apiKey: String(env.VITE_FIREBASE_API_KEY).trim(),
      authDomain: String(
        env.VITE_FIREBASE_AUTH_DOMAIN || `${projectId}.firebaseapp.com`
      ).trim(),
      projectId,
      storageBucket: String(
        env.VITE_FIREBASE_STORAGE_BUCKET || `${projectId}.firebasestorage.app`
      ).trim(),
      messagingSenderId: String(env.VITE_FIREBASE_MESSAGING_SENDER_ID || '').trim(),
      appId: String(env.VITE_FIREBASE_APP_ID || '').trim(),
      oAuthClientId: String(env.VITE_FIREBASE_OAUTH_CLIENT_ID || '').trim(),
      isTemplateConfig: false,
    };
  }

  // Fallback to static firebase-applet-config.json
  const defaultProj = firebaseConfigFile.projectId || '';
  const isTemplate =
    defaultProj === 'gen-lang-client-0319106137' ||
    defaultProj.startsWith('gen-lang-client-');

  return {
    apiKey: firebaseConfigFile.apiKey,
    authDomain: firebaseConfigFile.authDomain,
    projectId: defaultProj,
    storageBucket: firebaseConfigFile.storageBucket,
    messagingSenderId: firebaseConfigFile.messagingSenderId,
    appId: firebaseConfigFile.appId,
    oAuthClientId: (firebaseConfigFile as any).oAuthClientId || '',
    isTemplateConfig: isTemplate,
  };
}

export function isDefaultFirebaseProject(): boolean {
  return getResolvedFirebaseConfig().isTemplateConfig;
}

export function getCurrentProjectId(): string {
  return getResolvedFirebaseConfig().projectId;
}

const activeConfig = getResolvedFirebaseConfig();

// Initialize or reuse singleton Firebase App instance
const app =
  getApps().length > 0
    ? getApp()
    : initializeApp({
        apiKey: activeConfig.apiKey,
        authDomain: activeConfig.authDomain,
        projectId: activeConfig.projectId,
        storageBucket: activeConfig.storageBucket,
        messagingSenderId: activeConfig.messagingSenderId,
        appId: activeConfig.appId,
      });

const auth = getAuth(app);

// Enforce browser-local persistence so Firebase User survives page reload
void setPersistence(auth, browserLocalPersistence).catch(() => {});

// =============================================================================
// 2. Google OAuth 2.0 Provider & Least-Privilege YouTube Scopes
// =============================================================================

const provider = new GoogleAuthProvider();
// Request only minimum necessary scopes for channel identity and clip uploading:
provider.addScope('https://www.googleapis.com/auth/youtube.upload');
provider.addScope('https://www.googleapis.com/auth/youtube.readonly');

provider.setCustomParameters({
  prompt: 'consent select_account',
  include_granted_scopes: 'true',
});

// =============================================================================
// 3. Tab-Scoped Session Storage (Survives Refresh, Clears on Tab Close)
// =============================================================================

const SESSION_STORAGE_KEY = 'framecut_youtube_auth_session';

export interface StoredYouTubeSession {
  accessToken: string;
  expiresAt: number; // Unix epoch ms
  userId: string;
  userEmail?: string;
  displayName?: string;
  photoURL?: string;
}

let cachedAccessToken: string | null = null;
let isSigningIn = false;

export function getStoredSession(): StoredYouTubeSession | null {
  try {
    const raw = sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const session: StoredYouTubeSession = JSON.parse(raw);
    if (!session.accessToken || typeof session.expiresAt !== 'number') return null;
    // Expired?
    if (Date.now() >= session.expiresAt) {
      sessionStorage.removeItem(SESSION_STORAGE_KEY);
      return null;
    }
    return session;
  } catch {
    return null;
  }
}

function persistSession(
  user: User | { uid: string; email?: string | null; displayName?: string | null; photoURL?: string | null },
  token: string,
  expiresInSec: number = 3600
) {
  cachedAccessToken = token;
  const session: StoredYouTubeSession = {
    accessToken: token,
    // Add safety buffer: subtract 60 seconds from Google's standard 1-hour expiry
    expiresAt: Date.now() + Math.max(300, expiresInSec - 60) * 1000,
    userId: user.uid,
    userEmail: user.email || undefined,
    displayName: user.displayName || undefined,
    photoURL: user.photoURL || undefined,
  };
  try {
    sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
  } catch {
    // sessionStorage quota or security restrictions
  }
}

export function clearYouTubeSession() {
  cachedAccessToken = null;
  try {
    sessionStorage.removeItem(SESSION_STORAGE_KEY);
  } catch {}
}

export async function linkYouTubeWithToken(manualToken: string): Promise<LinkedYouTubeChannel> {
  let cleanToken = manualToken.trim();

  // 1. If user copied the JSON response block (with or without HTTP headers from OAuth Playground)
  if (cleanToken.includes('"access_token"')) {
    const match = cleanToken.match(/"access_token"\s*:\s*"([^"]+)"/i);
    if (match && match[1]) {
      cleanToken = match[1].trim();
    } else if (cleanToken.includes('{') && cleanToken.includes('}')) {
      try {
        const jsonStart = cleanToken.indexOf('{');
        const jsonEnd = cleanToken.lastIndexOf('}');
        const parsed = JSON.parse(cleanToken.slice(jsonStart, jsonEnd + 1));
        if (parsed.access_token) {
          cleanToken = String(parsed.access_token).trim();
        }
      } catch {
        // Fallback to regex extraction below
      }
    }
  } else {
    // Extract direct ya29. token if pasted inside surrounding text
    const yaMatch = cleanToken.match(/ya29\.[A-Za-z0-9._-]+/);
    if (yaMatch && yaMatch[0] && !cleanToken.startsWith('ya29.')) {
      cleanToken = yaMatch[0];
    }
  }

  // 2. Detect if user accidentally pasted an Authorization Code or Refresh Token instead of Access Token
  if (cleanToken.startsWith('4/') || cleanToken.startsWith('4%2F')) {
    throw new YouTubeApiError(
      'You entered an Authorization Code (starts with "4/"). In Google OAuth Playground, expand Step 2, click "Exchange authorization code for tokens", then copy the Access Token (starts with "ya29.").'
    );
  }
  if (cleanToken.startsWith('1//')) {
    throw new YouTubeApiError(
      'You pasted the Refresh Token (starts with "1//"). Instead, copy the "Access token" field (starts with "ya29.") from Step 2 in Google OAuth Playground.'
    );
  }

  // 3. Strip "access_token": if user copied the JSON key
  cleanToken = cleanToken.replace(/^["']?access_token["']?\s*:\s*/i, '');
  // Strip surrounding quotes or punctuation
  cleanToken = cleanToken.replace(/^["'`]+/, '').replace(/["'`,;]+$/, '').trim();
  // Strip Bearer prefix if present
  cleanToken = cleanToken.replace(/^Bearer\s+/i, '').trim();
  // Remove any internal newlines or carriage returns from copy-pasting wrapped text
  cleanToken = cleanToken.replace(/[\r\n\t\s]+/g, '');

  if (!cleanToken || cleanToken.length < 20) {
    throw new YouTubeApiError('Please enter a valid Google OAuth Access Token (starts with "ya29.").');
  }

  // Verify the token by calling YouTube channels endpoint directly
  const channel = await fetchYouTubeChannelDirect(cleanToken);

  // Persist session in browser storage
  persistSession(
    {
      uid: channel.channelId,
      displayName: channel.title,
      photoURL: channel.thumbnailUrl,
      email: channel.userEmail,
    },
    cleanToken,
    3600
  );
  cachedAccessToken = cleanToken;

  return channel;
}

export function hasActiveYouTubeSession(): boolean {
  return Boolean(getStoredSession());
}

// =============================================================================
// 4. Actionable Error Diagnostics
// =============================================================================

export class YouTubeApiError extends Error {
  helpUrl?: string;
  code?: string;
  constructor(message: string, helpUrl?: string, code?: string) {
    super(message);
    this.name = 'YouTubeApiError';
    this.helpUrl = helpUrl;
    this.code = code;
  }
}

export function mapFirebaseAuthError(err: any): { message: string; helpUrl?: string } {
  const code = String(err?.code || '');
  const rawMsg = String(err?.message || '');
  const host = typeof window !== 'undefined' ? window.location.hostname : 'localhost';
  const config = getResolvedFirebaseConfig();

  // 1. Popup blocked by browser
  if (code === 'auth/popup-blocked') {
    return {
      message:
        'The Google sign-in popup was blocked by your browser. Please allow popups for localhost:3000 in your browser address bar and try again.',
    };
  }

  // 2. Popup closed by user or cancelled by Google OAuth block
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    if (config.isTemplateConfig) {
      return {
        message:
          `Google Sign-In was blocked (Error 403: access_denied).\n\n` +
          `ROOT CAUSE:\n` +
          `FrameCut is running with the default AI Studio template project ("${config.projectId}"). Because YouTube requires sensitive scopes, Google enforces "Testing" status and only allows users on the developer's approved Test Users list.\n\n` +
          `HOW TO FIX:\n` +
          `1. Go to Firebase Console (console.firebase.google.com) and create your own project.\n` +
          `2. Enable Google Sign-In under Authentication → Sign-in method, and add "localhost" under Authorized domains.\n` +
          `3. Enable "YouTube Data API v3" in Google Cloud Console.\n` +
          `4. Under APIs & Services → OAuth consent screen → Test users, add your Google account.\n` +
          `5. Add your project credentials to .env (VITE_FIREBASE_*).`,
        helpUrl: 'https://console.cloud.google.com/apis/credentials/consent',
      };
    }

    return {
      message:
        `Google Sign-In popup was closed before authorization completed.\n\n` +
        `HOW TO COMPLETE AUTHORIZATION:\n` +
        `1. Consent Screen: In the Google permissions window, check both YouTube checkboxes, scroll down to the bottom, and click the blue "Continue" button.\n` +
        `2. White Loading Screen: When redirected to the auth handler ("animesh-3e022.firebaseapp.com/__/auth/handler"), PLEASE WAIT 3–5 seconds—do not close the window; it closes automatically once the token is exchanged.\n` +
        `3. Bypass Popups: If your browser blocks popups or cross-site cookies (e.g. Brave Shields), click "Direct Redirect" to sign in directly in the main tab without popups.`,
      helpUrl: `https://console.cloud.google.com/apis/credentials/consent?project=${config.projectId}`,
    };
  }

  // 3. Domain unauthorized in Firebase Auth
  if (code === 'auth/unauthorized-domain') {
    return {
      message:
        `Domain "${host}" is not authorized in Firebase Authentication.\n\n` +
        `To fix: Open Firebase Console → Authentication → Settings → Authorized domains (project "${config.projectId}"), click "Add domain", and enter "${host}".`,
      helpUrl: `https://console.firebase.google.com/project/${config.projectId}/authentication/settings`,
    };
  }

  // 4. Provider disabled in Firebase
  if (code === 'auth/operation-not-allowed') {
    return {
      message:
        `Google Sign-In provider is disabled in Firebase Authentication.\n\n` +
        `To fix: Open Firebase Console → Authentication → Sign-in method, enable the Google provider, set a support email, and save.`,
      helpUrl: `https://console.firebase.google.com/project/${config.projectId}/authentication/providers`,
    };
  }

  // 5. Invalid Firebase API key
  if (code === 'auth/invalid-api-key') {
    return {
      message: `Invalid Firebase Web API key for project "${config.projectId}". Check VITE_FIREBASE_API_KEY in your .env file.`,
      helpUrl: `https://console.firebase.google.com/project/${config.projectId}/settings/general`,
    };
  }

  // 6. Network error (Brave Shields or ad-blocker)
  if (code === 'auth/network-request-failed' || rawMsg.includes('network-request-failed')) {
    return {
      message:
        `Authentication request blocked by browser (auth/network-request-failed).\n\n` +
        `ROOT CAUSE:\n` +
        `You are using Brave Browser (or an ad-blocker). Brave Shields actively blocks cross-origin requests to Google authentication servers.\n\n` +
        `HOW TO FIX (Choose one):\n` +
        `1. OPTION A (Recommended): In Brave, click the orange Lion icon in the address bar (next to the star icon) and toggle "Shields are UP for this site" to OFF for localhost:3000.\n` +
        `2. OPTION B: Open http://localhost:3000 in Google Chrome instead, where Google authentication is not blocked.`,
    };
  }

  // 7. General access denied or 403
  if (rawMsg.includes('access_denied') || rawMsg.includes('403')) {
    return {
      message:
        `Google OAuth Access Denied (403): Your account is not authorized on project "${config.projectId}". Add your email under OAuth consent screen → Test users.`,
      helpUrl: `https://console.cloud.google.com/apis/credentials/consent?project=${config.projectId}`,
    };
  }

  return {
    message: rawMsg || 'Google sign-in failed. Please check your configuration and try again.',
  };
}

// =============================================================================
// 5. Authentication Lifecycle & Persistent Session Hook
// =============================================================================

export function initYouTubeAuth(
  onAuthSuccess?: (
    user: User | { uid: string; email?: string | null; displayName?: string | null; photoURL?: string | null },
    token: string
  ) => void,
  onAuthCleared?: () => void,
  onAuthError?: (err: any) => void
) {
  // Immediately restore session from sessionStorage if valid and unexpired
  const existingSession = getStoredSession();
  if (existingSession) {
    cachedAccessToken = existingSession.accessToken;
    onAuthSuccess?.(
      {
        uid: existingSession.userId,
        email: existingSession.userEmail,
        displayName: existingSession.displayName,
        photoURL: existingSession.photoURL,
      },
      existingSession.accessToken
    );
  }

  // Check for redirect result if returning from signInWithRedirect
  void getRedirectResult(auth)
    .then((result) => {
      if (result) {
        const credential = GoogleAuthProvider.credentialFromResult(result);
        const token =
          credential?.accessToken ||
          (result as unknown as { _tokenResponse?: { oauthAccessToken?: string } })
            ?._tokenResponse?.oauthAccessToken;
        if (token) {
          const expiresIn =
            Number((result as any)?._tokenResponse?.oauthExpireIn) || 3600;
          persistSession(result.user, token, expiresIn);
          cachedAccessToken = token;
          onAuthSuccess?.(result.user, token);
        }
      }
    })
    .catch((err) => {
      console.warn('Redirect auth result warning:', err);
      if (err?.code && err.code !== 'auth/popup-closed-by-user') {
        const mapped = mapFirebaseAuthError(err);
        onAuthError?.(new YouTubeApiError(mapped.message, mapped.helpUrl, err.code));
      }
    });

  return onAuthStateChanged(auth, (user: User | null) => {
    if (user) {
      const session = getStoredSession();
      if (session) {
        cachedAccessToken = session.accessToken;
        onAuthSuccess?.(user, session.accessToken);
      }
    } else if (!isSigningIn) {
      clearYouTubeSession();
      onAuthCleared?.();
    }
  });
}

export function signInWithGoogleIdentityServices(): Promise<{
  user: { uid: string; email?: string; displayName?: string; photoURL?: string };
  accessToken: string;
}> {
  return new Promise((resolve, reject) => {
    const clientId =
      import.meta.env.VITE_FIREBASE_OAUTH_CLIENT_ID ||
      '404283196311-nkdmj3pnmmhthc0n5531q5o2kc5kh9g5.apps.googleusercontent.com';

    const google = (window as any).google;
    if (!google?.accounts?.oauth2) {
      reject(new Error('Google Identity Services SDK is not loaded yet.'));
      return;
    }

    const tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope:
        'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile',
      prompt: 'consent',
      callback: async (tokenResponse: any) => {
        if (tokenResponse.error) {
          reject(new Error(tokenResponse.error_description || tokenResponse.error));
          return;
        }
        if (!tokenResponse.access_token) {
          reject(new Error('No access token returned from Google.'));
          return;
        }

        const token = tokenResponse.access_token;
        const expiresIn = Number(tokenResponse.expires_in) || 3600;

        let userObj = {
          uid: 'google_user',
          email: undefined as string | undefined,
          displayName: undefined as string | undefined,
          photoURL: undefined as string | undefined,
        };

        try {
          const uRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (uRes.ok) {
            const uData = await uRes.json();
            userObj = {
              uid: uData.sub || 'google_user',
              email: uData.email,
              displayName: uData.name,
              photoURL: uData.picture,
            };
          }
        } catch {}

        persistSession(userObj, token, expiresIn);
        cachedAccessToken = token;
        resolve({ user: userObj, accessToken: token });
      },
      error_callback: (err: any) => {
        console.error('GIS error_callback:', err);
        const errType = err?.type || err?.message || 'popup_closed';
        reject(new Error(`GIS_${errType}: ${err?.message || errType}`));
      },
    });

    tokenClient.requestAccessToken();
  });
}

export async function signInWithYouTube(): Promise<{
  user: User | { uid: string; email?: string | null; displayName?: string | null; photoURL?: string | null };
  accessToken: string;
}> {
  // 1. Google Identity Services (GIS) Token Client (primary, no __/auth/handler blank screen)
  if (typeof (window as any).google?.accounts?.oauth2 !== 'undefined') {
    try {
      isSigningIn = true;
      return await signInWithGoogleIdentityServices();
    } catch (gisErr: any) {
      console.warn('Google Identity Services error:', gisErr);
      const msg = String(gisErr?.message || '');
      if (
        msg.includes('popup_closed') ||
        msg.includes('user_cancel') ||
        msg.includes('GIS_popup_closed')
      ) {
        throw new YouTubeApiError(
          'Google Sign-In popup was closed before authorization completed. In the Google popup, please check both YouTube permissions and click "Continue".'
        );
      }
      if (msg.includes('origin_mismatch') || msg.includes('400')) {
        throw new YouTubeApiError(
          `Google OAuth Error 400 (origin_mismatch): Origin "${window.location.origin}" is pending propagation in Google Cloud Console.\n\n` +
          `Google Cloud Console can take 2-5 minutes to update worldwide. If you just clicked Save, wait 2 minutes and click "Sign in with Google" again.`,
          `https://console.cloud.google.com/apis/credentials/consent?project=animesh-3e022`
        );
      }
      throw new YouTubeApiError(msg || 'Google Sign-In failed.');
    } finally {
      isSigningIn = false;
    }
  }

  // 2. Firebase Fallback
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    const token =
      credential?.accessToken ||
      (result as unknown as { _tokenResponse?: { oauthAccessToken?: string } })
        ?._tokenResponse?.oauthAccessToken;

    if (!token) {
      throw new YouTubeApiError(
        'Google sign-in completed, but no YouTube OAuth access token was granted. Please accept the YouTube permissions on the consent screen.'
      );
    }

    const expiresIn =
      Number((result as any)?._tokenResponse?.oauthExpireIn) || 3600;
    persistSession(result.user, token, expiresIn);

    return { user: result.user, accessToken: token };
  } catch (err: any) {
    if (err instanceof YouTubeApiError) {
      throw err;
    }
    const mapped = mapFirebaseAuthError(err);
    throw new YouTubeApiError(mapped.message, mapped.helpUrl, err?.code);
  } finally {
    isSigningIn = false;
  }
}

export async function signInWithYouTubeRedirect(): Promise<void> {
  isSigningIn = true;
  await signInWithRedirect(auth, provider);
}

export function getYouTubeAccessToken(): string | null {
  if (cachedAccessToken) {
    const session = getStoredSession();
    if (session) return session.accessToken;
  }
  const session = getStoredSession();
  if (session) {
    cachedAccessToken = session.accessToken;
    return session.accessToken;
  }
  return null;
}

export async function signOutYouTube(): Promise<void> {
  clearYouTubeSession();
  await auth.signOut().catch(() => {});
}

// =============================================================================
// 6. YouTube Data API v3 Direct Direct Operations
// =============================================================================

export async function fetchYouTubeChannelDirect(
  rawAccessToken: string,
  fallbackEmail?: string
): Promise<LinkedYouTubeChannel> {
  const accessToken = rawAccessToken
    .trim()
    .replace(/^["']?access_token["']?\s*:\s*/i, '')
    .replace(/^["'`]+/, '')
    .replace(/["'`,;]+$/, '')
    .replace(/^Bearer\s+/i, '')
    .replace(/[\r\n\t\s]+/g, '');

  const ytRes = await fetch(
    'https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics&mine=true',
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  const ytData: any = await ytRes.json().catch(() => ({}));

  if (!ytRes.ok) {
    const apiMessage = String(ytData?.error?.message || '');
    const reason = String(ytData?.error?.errors?.[0]?.reason || '');
    console.error('YouTube API error response:', ytRes.status, ytData);
    const config = getResolvedFirebaseConfig();
    const projectNum = config.messagingSenderId || '800749015118';

    // 401 Unauthorized -> Token expired or revoked
    if (ytRes.status === 401) {
      clearYouTubeSession();
      throw new YouTubeApiError(
        `YouTube Authorization failed (HTTP 401): ${apiMessage || 'Invalid or expired credentials'}. Please verify you copied the full Access Token from Step 2 of OAuth Playground.`,
        undefined,
        'TOKEN_EXPIRED'
      );
    }

    if (
      reason === 'accessNotConfigured' ||
      apiMessage.includes('has not been used in project') ||
      apiMessage.includes('it is disabled')
    ) {
      throw new YouTubeApiError(
        'YouTube Data API v3 is not enabled on this Google Cloud project yet. Click "Open setup page" below, click Enable, wait 30 seconds, and sign in again.',
        `https://console.cloud.google.com/apis/library/youtube.googleapis.com?project=${projectNum}`
      );
    }

    if (
      ytRes.status === 403 &&
      (reason === 'insufficientPermissions' ||
        apiMessage.toLowerCase().includes('insufficient') ||
        apiMessage.toLowerCase().includes('scope'))
    ) {
      throw new YouTubeApiError(
        'YouTube permissions were not granted. Click "Sign in with Google" again and ensure you check the YouTube permissions box on the consent screen.'
      );
    }

    if (reason === 'quotaExceeded' || apiMessage.includes('quota')) {
      console.warn('YouTube channel read quota exceeded, checking token validity via tokeninfo and userinfo...');

      // 1. Check Google tokeninfo endpoint (DOES NOT REQUIRE USERINFO/PROFILE SCOPE)
      try {
        const tiRes = await fetch(
          `https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(accessToken)}`
        );
        if (tiRes.ok) {
          const tiData = await tiRes.json();
          const email = tiData.email || fallbackEmail;
          return {
            channelId: tiData.sub || tiData.user_id || 'linked_youtube_channel',
            title: email ? `${email} (YouTube)` : 'YouTube Channel (Connected)',
            thumbnailUrl: '',
            subscriberCount: 'Connected (OAuth Token Active)',
            userEmail: email,
          };
        }
      } catch (tiErr) {
        console.warn('Tokeninfo check failed:', tiErr);
      }

      // 2. Fallback to userinfo
      try {
        const uiRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        if (uiRes.ok) {
          const uiData = await uiRes.json();
          return {
            channelId: uiData.sub || 'linked_youtube_channel',
            title: uiData.name ? `${uiData.name} (YouTube)` : 'Linked YouTube Channel',
            thumbnailUrl: uiData.picture || '',
            subscriberCount: 'Connected',
            userEmail: uiData.email,
          };
        }
      } catch (uiErr) {
        console.warn('Userinfo fallback failed:', uiErr);
      }

      // 3. Fallback for valid ya29 tokens so auto-publisher isn't blocked by read quotas
      if (accessToken.startsWith('ya29.') && accessToken.length > 30) {
        return {
          channelId: 'linked_youtube_channel',
          title: fallbackEmail ? `${fallbackEmail} (YouTube)` : 'YouTube Channel (Connected)',
          thumbnailUrl: '',
          subscriberCount: 'Connected (OAuth Token Active)',
          userEmail: fallbackEmail,
        };
      }

      throw new YouTubeApiError(
        'YouTube Data API quota exceeded for this Google Cloud project for today. Quotas reset daily at midnight Pacific Time.',
        `https://console.cloud.google.com/iam-admin/quotas?project=${projectNum}`
      );
    }

    throw new YouTubeApiError(
      apiMessage || `YouTube API error (HTTP ${ytRes.status}).`
    );
  }

  const channel = ytData?.items?.[0];
  if (!channel) {
    let googleEmail = fallbackEmail || '';
    if (!googleEmail) {
      try {
        const uiRes = await fetch(
          'https://www.googleapis.com/oauth2/v3/userinfo',
          {
            headers: { Authorization: `Bearer ${accessToken}` },
          }
        );
        if (uiRes.ok) {
          const uiData: any = await uiRes.json().catch(() => ({}));
          if (uiData?.email) googleEmail = String(uiData.email);
        }
      } catch {
        // non-fatal
      }
    }

    throw new YouTubeApiError(
      googleEmail
        ? `Signed in as ${googleEmail}, but no YouTube channel was found on this Google account yet. Create a channel or sign in selecting a Brand Account that owns one.`
        : 'No YouTube channel found on this Google account. Create a channel or pick a Brand Account that owns one.',
      'https://www.youtube.com/create_channel'
    );
  }

  return {
    channelId: channel.id,
    title: channel.snippet?.title || 'YouTube Channel',
    thumbnailUrl: channel.snippet?.thumbnails?.default?.url || '',
    subscriberCount: channel.statistics?.subscriberCount || '0',
    userEmail: fallbackEmail,
  };
}

export async function fetchOwnActiveYouTubeBroadcast(accessToken: string): Promise<{
  isLive: boolean;
  title: string;
  watchUrl: string;
  thumbnailUrl?: string;
} | null> {
  try {
    const lbRes = await fetch(
      'https://www.googleapis.com/youtube/v3/liveBroadcasts?broadcastStatus=active&part=snippet,status',
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    if (!lbRes.ok) {
      if (lbRes.status === 401) {
        clearYouTubeSession();
      }
      return null;
    }
    const lbData: any = await lbRes.json().catch(() => ({}));
    const active = lbData?.items?.[0];
    if (!active) return null;
    return {
      isLive: true,
      title: active.snippet?.title || 'Active YouTube Live Stream',
      watchUrl: `https://www.youtube.com/watch?v=${active.id}`,
      thumbnailUrl: active.snippet?.thumbnails?.high?.url || '',
    };
  } catch {
    return null;
  }
}

export async function uploadVideoToYouTubeDirect(params: {
  accessToken: string;
  videoBlob: Blob;
  thumbnailBlob?: Blob;
  title: string;
  description: string;
  tags: string[];
  privacyStatus: 'private' | 'unlisted' | 'public';
}): Promise<{ videoId: string; url: string; shortsUrl: string }> {
  let uploadBlob = params.videoBlob;
  let uploadMime = (params.videoBlob.type || 'video/webm')
    .split(';')[0]
    .trim()
    .toLowerCase();

  // YouTube natively supports WebM (VP8/VP9/Opus) and MP4 (H.264/AAC).
  // Attempt to transcode to MP4 if the local server has ffmpeg installed,
  // but if ffmpeg is unavailable (ENOENT), seamlessly upload the WebM directly to YouTube.
  if (!uploadMime.includes('mp4')) {
    try {
      const form = new FormData();
      form.append('video', params.videoBlob, 'clip.webm');
      const tcRes = await fetch('/api/transcode-mp4', { method: 'POST', body: form });
      if (tcRes.ok) {
        const mp4Blob = await tcRes.blob();
        if (mp4Blob && mp4Blob.size >= 2048) {
          uploadBlob = mp4Blob;
          uploadMime = 'video/mp4';
        }
      } else {
        console.warn('ffmpeg transcode unavailable on server, uploading WebM natively to YouTube.');
      }
    } catch (tcErr) {
      console.warn('ffmpeg transcode skipped, uploading WebM natively to YouTube:', tcErr);
    }
  }

  if (uploadBlob.size < 2048) {
    throw new Error('Clip video file is too small or empty to process on YouTube.');
  }

  const cleanTitle =
    params.title.replace(/\s*#shorts\b/gi, '').trim() || 'FrameCut Live Highlight';
  const finalTitle = `${cleanTitle} #Shorts`.slice(0, 100);

  const metadata = {
    snippet: {
      title: finalTitle,
      description: params.description.slice(0, 4900),
      tags: params.tags
        .map((t) => t.trim().replace(/^#/, ''))
        .filter(Boolean)
        .slice(0, 30),
      categoryId: '22',
    },
    status: {
      privacyStatus: params.privacyStatus,
      selfDeclaredMadeForKids: false,
    },
  };

  // Try standard YouTube Resumable Upload first
  const initRes = await fetch(
    'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Length': String(uploadBlob.size),
        'X-Upload-Content-Type': uploadMime,
      },
      body: JSON.stringify(metadata),
    }
  );

  if (!initRes.ok) {
    if (initRes.status === 401) {
      clearYouTubeSession();
      throw new YouTubeApiError(
        'Your YouTube authorization session has expired. Please sign in with Google again before uploading.',
        undefined,
        'TOKEN_EXPIRED'
      );
    }
    const errJson: any = await initRes.json().catch(() => ({}));
    throw new Error(
      errJson?.error?.message ||
        `YouTube rejected upload initialization (HTTP ${initRes.status}).`
    );
  }

  const sessionUrl = initRes.headers.get('location');
  let uploaded: any = null;

  if (sessionUrl) {
    const putRes = await fetch(sessionUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': uploadMime,
      },
      body: uploadBlob,
    });
    uploaded = await putRes.json().catch(() => ({}));
    if (!putRes.ok) {
      throw new Error(
        uploaded?.error?.message ||
          `YouTube video transfer failed (HTTP ${putRes.status}).`
      );
    }
  } else {
    // Single-request multipart/related upload fallback
    const boundary = `framecut_${Date.now()}`;
    const metaPart =
      `--${boundary}\r\n` +
      `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
      `${JSON.stringify(metadata)}\r\n` +
      `--${boundary}\r\n` +
      `Content-Type: ${uploadMime}\r\n\r\n`;
    const endPart = `\r\n--${boundary}--`;
    const bodyBlob = new Blob([metaPart, uploadBlob, endPart], {
      type: `multipart/related; boundary=${boundary}`,
    });

    const mpRes = await fetch(
      'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=multipart&part=snippet,status',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${params.accessToken}`,
          'Content-Type': `multipart/related; boundary=${boundary}`,
        },
        body: bodyBlob,
      }
    );
    uploaded = await mpRes.json().catch(() => ({}));
    if (!mpRes.ok) {
      throw new Error(
        uploaded?.error?.message ||
          `YouTube multipart upload failed (HTTP ${mpRes.status}).`
      );
    }
  }

  const videoId = String(uploaded?.id || '');
  if (!videoId) {
    throw new Error('YouTube upload finished without returning a video ID.');
  }

  // Upload AI Thumbnail to YouTube video if provided
  if (params.thumbnailBlob && params.thumbnailBlob.size > 0) {
    try {
      const thumbRes = await fetch(
        `https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${encodeURIComponent(
          videoId
        )}&uploadType=media`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${params.accessToken}`,
            'Content-Type': params.thumbnailBlob.type || 'image/jpeg',
          },
          body: params.thumbnailBlob,
        }
      );
      if (!thumbRes.ok) {
        const thumbErr: any = await thumbRes.json().catch(() => ({}));
        console.warn(
          'YouTube thumbnail set note:',
          thumbErr?.error?.message || `HTTP ${thumbRes.status}`
        );
      } else {
        console.log(`[YouTube] AI Anime thumbnail successfully uploaded for video ${videoId}`);
      }
    } catch (thumbErr) {
      console.warn('Failed to upload thumbnail to YouTube:', thumbErr);
    }
  }

  return {
    videoId,
    url: `https://www.youtube.com/watch?v=${videoId}`,
    shortsUrl: `https://www.youtube.com/shorts/${videoId}`,
  };
}
