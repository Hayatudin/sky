import { QueryClient } from '@tanstack/react-query';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5 * 60 * 1000,
      gcTime: 30 * 60 * 1000,
      refetchOnWindowFocus: false,
      refetchOnReconnect: true,
      retry: (failureCount, error: any) => {
        const msg = (error?.message || '').toLowerCase();
        if (
          msg.includes('unauthorized') ||
          msg.includes('forbidden') ||
          msg.includes('not found') ||
          msg.includes('api error: 400') ||
          msg.includes('api error: 401') ||
          msg.includes('api error: 403') ||
          msg.includes('api error: 404')
        ) {
          return false;
        }
        return failureCount < 1;
      },
      retryDelay: (attemptIndex) => Math.min(2000 * 2 ** attemptIndex, 6000),
    },
  },
});
