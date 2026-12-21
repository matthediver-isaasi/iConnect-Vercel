import { useQuery } from '@tanstack/react-query';
import { base44 } from '../api/base44Client';
import { publicClient } from '../api/publicClient';
import { useLayoutContext } from '../contexts/LayoutContext';
import {
  fetchNewsPostBySlug,
  isNewsPostPubliclyVisible,
  isNewsPostVisibleInListing,
} from '../lib/newsPostLookup';

/**
 * Hybrid hook for fetching news posts data.
 * 
 * This hook automatically detects whether the user is authenticated and routes
 * to the appropriate data source:
 * - Authenticated users: base44.entities.NewsPost (full data)
 * - Public visitors: publicClient.listNews() (public-safe data only)
 * 
 * SECURITY: Only trusts memberInfo from LayoutContext (validated via /api/auth/me).
 * Does NOT trust localStorage directly to prevent stale session attacks.
 * 
 * @param {Object} options - Query options
 * @param {boolean} options.forcePublic - Force using public API even if authenticated
 * @returns {Object} Query result with news posts data
 */
export function useNewsPostsData({ forcePublic = false, includeArchived = false } = {}) {
  const { memberInfo, forcePublicLayout, sessionValidated } = useLayoutContext();
  
  const isAuthenticated = !!memberInfo && !!sessionValidated && !forcePublicLayout && !forcePublic;
  const shouldIncludeArchived = isAuthenticated && Boolean(includeArchived);
  
  return useQuery({
    queryKey: ['news-posts', isAuthenticated ? 'authenticated' : 'public', shouldIncludeArchived ? 'with-archived' : 'active'],
    queryFn: async () => {
      try {
        if (isAuthenticated) {
          const data = await base44.entities.NewsPost.list('-published_date');
          const now = new Date();
          return (data || []).filter((n) =>
            isNewsPostVisibleInListing(n, { includeArchived: shouldIncludeArchived, now })
          );
        } else {
          const data = await publicClient.listNews();
          const now = new Date();
          return (data || []).filter((n) => isNewsPostPubliclyVisible(n, now));
        }
      } catch (error) {
        console.error('[useNewsPostsData] Error loading news posts:', error);
        if (isAuthenticated) {
          console.log('[useNewsPostsData] Falling back to public API');
          try {
            const publicData = await publicClient.listNews();
            const now = new Date();
            return (publicData || []).filter((n) => isNewsPostPubliclyVisible(n, now));
          } catch (fallbackError) {
            console.error('[useNewsPostsData] Fallback also failed:', fallbackError);
            throw fallbackError;
          }
        }
        throw error;
      }
    },
    staleTime: 0,
    refetchOnMount: true,
  });
}

/**
 * Hybrid hook for fetching a single news post by slug.
 * 
 * SECURITY: Only trusts memberInfo from LayoutContext (validated via /api/auth/me).
 * Does NOT trust localStorage directly to prevent stale session attacks.
 * 
 * @param {string} slug - The news post slug to fetch
 * @param {Object} options - Query options  
 * @param {boolean} options.forcePublic - Force using public API even if authenticated
 * @returns {Object} Query result with news post data
 */
export function useNewsPostBySlug(slug, { forcePublic = false } = {}) {
  const { memberInfo, forcePublicLayout, sessionValidated } = useLayoutContext();
  
  const isAuthenticated = !!memberInfo && !!sessionValidated && !forcePublicLayout && !forcePublic;
  
  return useQuery({
    queryKey: ['news-post', slug, isAuthenticated ? 'authenticated' : 'public'],
    enabled: !!slug,
    // Server-side slug lookup (slugs may be shared by a draft copy), with a
    // public by-slug fallback whenever the member lookup finds nothing.
    queryFn: () => fetchNewsPostBySlug({
      slug,
      isAuthenticated,
      newsEntity: base44.entities.NewsPost,
      publicApi: publicClient,
    }),
    staleTime: 30 * 1000,
  });
}

/**
 * Hybrid hook for fetching a single news post by ID.
 * 
 * SECURITY: Only trusts memberInfo from LayoutContext (validated via /api/auth/me).
 * Does NOT trust localStorage directly to prevent stale session attacks.
 * 
 * @param {string} newsId - The news post ID to fetch
 * @param {Object} options - Query options  
 * @param {boolean} options.forcePublic - Force using public API even if authenticated
 * @returns {Object} Query result with news post data
 */
export function useNewsPostData(newsId, { forcePublic = false } = {}) {
  const { memberInfo, forcePublicLayout, sessionValidated } = useLayoutContext();
  
  const isAuthenticated = !!memberInfo && !!sessionValidated && !forcePublicLayout && !forcePublic;
  
  return useQuery({
    queryKey: ['news-post', newsId, isAuthenticated ? 'authenticated' : 'public'],
    enabled: !!newsId,
    queryFn: async () => {
      try {
        if (isAuthenticated) {
          const post = await base44.entities.NewsPost.get(newsId);
          if (!post) return null;
          const now = new Date();
          if (!isNewsPostPubliclyVisible(post, now)) {
            return null;
          }
          return post;
        } else {
          const data = await publicClient.getNewsPost(newsId);
          return isNewsPostPubliclyVisible(data, new Date()) ? data : null;
        }
      } catch (error) {
        console.error('[useNewsPostData] Error loading news post:', error);
        if (isAuthenticated) {
          console.log('[useNewsPostData] Falling back to public API');
          try {
            return await publicClient.getNewsPost(newsId);
          } catch (fallbackError) {
            console.error('[useNewsPostData] Fallback also failed:', fallbackError);
            throw fallbackError;
          }
        }
        throw error;
      }
    },
    staleTime: 30 * 1000,
  });
}
