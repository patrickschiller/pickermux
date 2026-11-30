import {
  CompanionControlError,
  companionFailure,
  companionSuccess,
  createCompanionProgress,
  readCompanionOllamaProgressRequest,
  readCompanionRequest,
} from "./companion-control.mjs";
import { projectOllamaLiveProgress } from "./ollama-live.mjs";

/** One bounded stdin request; all output is projected before crossing into Swift. */
export async function runCompanionCli(argv, {
  input = process.stdin,
  output = process.stdout,
  progressOutput = process.stderr,
  statusImpl,
  ollamaProgressImpl,
  executeImpl,
} = {}) {
  let response;
  try {
    if (argv.length !== 1 || !["status", "run", "ollama-progress"].includes(argv[0])) throw new CompanionControlError("INVALID_REQUEST");
    if (argv[0] === "status") {
      response = await statusImpl();
    } else if (argv[0] === "ollama-progress") {
      const { showThinking } = await readCompanionOllamaProgressRequest(input);
      const progress = projectOllamaLiveProgress(await ollamaProgressImpl(showThinking), { showThinking });
      if (!progress) throw new CompanionControlError("OLLAMA_PROGRESS_UNAVAILABLE");
      response = { schemaVersion: 1, ok: true, code: "OK", data: progress };
    } else {
      const request = await readCompanionRequest(input);
      const result = await executeImpl(request, {
        onProgress(event) {
          progressOutput.write(`${JSON.stringify(createCompanionProgress(event))}\n`);
        },
      });
      const { schemaVersion, ok, code, ...data } = companionSuccess(request.action, result);
      response = { schemaVersion, ok, code, data };
    }
  } catch (error) {
    response = companionFailure(error);
  }
  output.write(`${JSON.stringify(response)}\n`);
  return response;
}
