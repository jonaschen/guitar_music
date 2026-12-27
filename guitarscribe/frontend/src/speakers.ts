// Sounds played together add up. With every volume at 100% the sum is more than the speakers can play and is cut off,
// which is heard as crackling. A context opened here gets one shared way out that turns such moments down instead.
// Everything in that context must use it: it delays sound by 6 ms, so a sound that went around it would be early.
const outputs = new WeakMap<BaseAudioContext, AudioNode>();
const THRESHOLD_DB = -3, RATIO = 20;

export function openSpeakers<T extends BaseAudioContext>(context: T): T {
  if (outputs.has(context)) return context;
  const limiter = context.createDynamicsCompressor(), volume = context.createGain();
  // Always two channels, so that mono and stereo sounds coming and going do not disturb it.
  limiter.channelCount = 2; limiter.channelCountMode = "explicit";
  limiter.threshold.value = THRESHOLD_DB; limiter.ratio.value = RATIO; limiter.knee.value = 0; limiter.attack.value = .003;
  // It starts closed and opens at the speed of its release: quickly at first, so the first note is not swallowed.
  limiter.release.setValueAtTime(.01, context.currentTime); limiter.release.setValueAtTime(.1, context.currentTime + .05);
  // Browsers make a compressor's output louder by a fixed amount (Web Audio spec, "makeup gain"). Undo it: below the
  // threshold the sound leaves exactly as it came.
  volume.gain.value = 10 ** (.6 * THRESHOLD_DB * (1 - 1 / RATIO) / 20);
  limiter.connect(volume).connect(context.destination);
  outputs.set(context, limiter);
  return context;
}

/** Where sound goes to be heard: the shared way out, or straight to the speakers in a context without one. */
export const speakers = (context: BaseAudioContext): AudioNode => outputs.get(context) ?? context.destination;
