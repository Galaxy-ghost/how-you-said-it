export const peopleModel = "clickup/pp-humansegv2-lite-onnx";
export const peopleRevision = "038128d0f16f3fc21bd775409e817b5e90786d15";

export const whisperRevisions = {
  base: "608c49e61301901684bc36cac8f74b95ff6b5a8e",
  small: "65caa70f294b46e1c33ff820aae6b16d048ab818",
};

export function whisperModel(name: string) {
  return `onnx-community/whisper-${name}_timestamped`;
}
