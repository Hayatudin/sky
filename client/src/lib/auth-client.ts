import { createAuthClient } from 'better-auth/react';

export const authClient = createAuthClient({
  baseURL: process.env.NEXT_PUBLIC_BETTER_AUTH_URL || 'http://localhost:4000',
  fetchOptions: {
    timeout: 30000,
    retry: {
      type: 'exponential',
      attempts: 2,
      baseDelay: 1000,
      maxDelay: 3000,
      shouldRetry: (response) => {
        if (!response) return true;
        return [408, 429, 502, 503, 504].includes(response.status);
      },
    },
  },
  user: {
    additionalFields: {
      role: {
        type: 'string',
        defaultValue: 'user',
      },
      agency: {
        type: 'string',
      },
      majorAgency: {
        type: 'string',
      },
    },
  },
});

export const {
  signIn,
  signOut,
  signUp,
  useSession,
  getSession,
  changePassword,
  updateUser,
} = authClient;
