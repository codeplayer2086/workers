// cPanel/Passenger starts this CommonJS entry point; the compiled server uses ESM.
process.chdir(__dirname);
import('./dist/server.mjs').catch((error) => {
  console.error('Mother Overseas failed to start:', error);
  process.exit(1);
});
