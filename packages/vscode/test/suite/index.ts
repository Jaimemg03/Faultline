// Minimal runner: sequential async checks, no test framework inside the extension host.
import { tests } from './extension.test';

export async function run(): Promise<void> {
  let failed = 0;
  for (const [name, fn] of tests) {
    try {
      await fn();
      console.log(`  ✓ ${name}`);
    } catch (err) {
      failed++;
      console.error(`  ✗ ${name}\n${(err as Error).stack ?? String(err)}`);
    }
  }
  console.log(`${tests.length - failed}/${tests.length} integration tests passed`);
  if (failed > 0) throw new Error(`${failed} integration test(s) failed`);
}
