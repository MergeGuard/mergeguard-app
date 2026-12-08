import { run } from 'probot';
import mergeGuardApp from './index';

// Probot loads .env, verifies webhook signatures, and starts the HTTP server.
void run(mergeGuardApp);
