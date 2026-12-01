import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { main } from './yanmu/cli/main.mjs';

export { createApp } from './yanmu/application.mjs';

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
