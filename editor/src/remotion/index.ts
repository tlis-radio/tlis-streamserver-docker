// Entry of the Remotion bundle (`remotion bundle`, see package.json): what the renderer in server.mjs opens.
import { registerRoot } from 'remotion';
import { Root } from './Root';

registerRoot(Root);
