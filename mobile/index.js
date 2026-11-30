// Keep the entrypoint local: Expo's legacy AppEntry resolves ../../App relative
// to its package, which is not this app root under pnpm's isolated layout.
import { registerRootComponent } from 'expo';
import App from './App';

registerRootComponent(App);
