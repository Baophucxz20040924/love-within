// Vite for browser checks that run their own backend next to a dev server: the app's config, with /api sent to the
// backend in LW_TEST_API_ORIGIN (for example http://127.0.0.1:4100) instead of the dev backend on port 4000.
import { mergeConfig } from 'vite';
import base from '../../vite.config';

const target = process.env.LW_TEST_API_ORIGIN;
if (!target) throw new Error('Set LW_TEST_API_ORIGIN to the test backend, e.g. http://127.0.0.1:4100');

// `preview` too, so a check can run against the production build (vite preview).
export default mergeConfig(base, { server: { proxy: { '/api': { target, changeOrigin: true } } }, preview: { proxy: { '/api': { target, changeOrigin: true } } } });
