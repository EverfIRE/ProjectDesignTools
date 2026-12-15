import { dotnet } from './vendor/dwg/dotnet.js';

async function initConverter() {
  const runtime = await dotnet.withDiagnosticTracing(false).create();
  const { mainAssemblyName } = runtime.getConfig();
  const exports = await runtime.getAssemblyExports(mainAssemblyName);
  await runtime.runMain(mainAssemblyName, []);
  return exports.Program.Convert;
}

self.addEventListener('message', async ({ data }) => {
  try {
    const convert = await initConverter();
    const result = convert(data);
    self.postMessage(result, [result.buffer]);
  } catch {
    self.postMessage(null);
  }
}, { once:true });
