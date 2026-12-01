/**
 * AWS Polly TTS Service
 * 
 * Provides high-quality neural TTS using AWS Polly with authentic
 * regional English accents (British, American, Australian, Irish,
 * South African, New Zealand)
 */

import { PollyClient, SynthesizeSpeechCommand } from "@aws-sdk/client-polly";
import { trackPollyCost } from "./cost-tracking-service";

// The voices in VOICES below are available in each accent's region: neural in us-east-1,
// eu-west-1 and ap-southeast-2; Curtis (generative) in ap-southeast-2, not eu-west-1.
//
// We route each accent to its OPTIMAL region for LATENCY:
//   eu-west-1      — British, Irish, Scottish (closest to UK)
//   ap-southeast-2  — Australian, New Zealand (closest to Australia/NZ)
//   us-east-1      — American (closest to US, also fallback for any)
//
// NOTE: Scottish accent is provided using British English (en-GB) voices with Scottish tone
const credentials = {
  accessKeyId: process.env.AWS_ACCESS_KEY_ID || "",
  secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY || "",
};

/**
 * Map accent to optimal AWS region for Polly Neural TTS
 */
/**
 * The apps save the accent as shown ("New Zealand", "British"); older rows are lowercase.
 * Every lookup goes through this, so "New Zealand" finds new_zealand. Before 2026-12-01 it
 * didn't, and New Zealand coaches spoke with the British voice.
 */
export function normalizeAccent(accent: string | undefined): string {
  return (accent || "british").trim().toLowerCase().replace(/[\s-]+/g, "_");
}

function getRegionForAccent(accent: string | undefined): string {
  const normalizedAccent = normalizeAccent(accent);
  
  const regionMap: Record<string, string> = {
    // EU accents → eu-west-1 (Dublin)
    british: process.env.AWS_REGION_BRITISH || "eu-west-1",
    irish: process.env.AWS_REGION_IRISH || "eu-west-1",
    scottish: process.env.AWS_REGION_SCOTTISH || "eu-west-1",
    
    // AP accents → ap-southeast-2 (Sydney)
    australian: process.env.AWS_REGION_AUSTRALIAN || "ap-southeast-2",
    new_zealand: process.env.AWS_REGION_NEW_ZEALAND || "ap-southeast-2",
    
    // US accent → us-east-1 (N. Virginia)
    american: process.env.AWS_REGION_AMERICAN || "us-east-1",
  };
  
  return regionMap[normalizedAccent] || "us-east-1";
}

/**
 * Create or retrieve a Polly client for the specified region
 */
const pollyClients: Record<string, PollyClient> = {};

function getPollyClient(region: string): PollyClient {
  if (!pollyClients[region]) {
    pollyClients[region] = new PollyClient({
      region,
      credentials,
    });
  }
  return pollyClients[region];
}

interface PollyVoice { id: string; engine: "neural" | "generative" }

/**
 * Coach voice per accent and gender (checked against Polly's voice list 2026-12-01).
 * - Australian male: Polly has no Australian male Neural voice. "Stephen", used before, is
 *   American. Curtis is Australian, on the generative engine (Sydney supports it).
 * - Irish and New Zealand: Polly has only a female voice (Niamh, Aria), so male → female,
 *   like the apps' female-only accents. "Sean", used before, doesn't exist in Polly: every
 *   Irish-male cue failed and fell back to an OpenAI voice.
 * - Scottish: no Scottish voice; uses the British ones.
 */
const VOICES: Record<string, { male: PollyVoice; female: PollyVoice }> = {
  british:     { male: { id: "Brian",   engine: "neural" },     female: { id: "Amy",    engine: "neural" } },
  american:    { male: { id: "Matthew", engine: "neural" },     female: { id: "Joanna", engine: "neural" } },
  australian:  { male: { id: "Curtis",  engine: "generative" }, female: { id: "Olivia", engine: "neural" } },
  irish:       { male: { id: "Niamh",   engine: "neural" },     female: { id: "Niamh",  engine: "neural" } },
  scottish:    { male: { id: "Brian",   engine: "neural" },     female: { id: "Amy",    engine: "neural" } },
  new_zealand: { male: { id: "Aria",    engine: "neural" },     female: { id: "Aria",   engine: "neural" } },
};

export function pollyVoiceFor(accent: string | undefined, gender: string | undefined): PollyVoice {
  const byGender = VOICES[normalizeAccent(accent)] || VOICES.british;
  return (gender || "male").toLowerCase() === "female" ? byGender.female : byGender.male;
}

/** Map coach accent and gender to the Polly voice ID */
export function mapAccentToPollyVoice(accent: string | undefined, gender: string | undefined): string {
  return pollyVoiceFor(accent, gender).id;
}

/**
 * Map accent to Polly language code
 */
function mapAccentToLanguageCode(accent: string | undefined): string {
  const normalizedAccent = normalizeAccent(accent);

  const languageMap: Record<string, string> = {
    british: "en-GB",
    american: "en-US",
    australian: "en-AU",
    irish: "en-IE",
    scottish: "en-GB",  // Scottish accent uses British English language code
    new_zealand: "en-NZ",
  };

  return languageMap[normalizedAccent] || "en-GB";
}

/**
 * Sanitize text before sending to Polly TTS.
 * Polly neural voices insert noticeable pauses on commas which sounds unnatural
 * for fast-paced live coaching. We remove commas entirely — the AI is prompted
 * to write comma-free sentences but this acts as a definitive safety net.
 *
 * Also strips other characters that cause audio artefacts:
 *  - Semicolons → period + space (they pause heavily)
 *  - Em-dashes used mid-sentence → space (natural rhythm break)
 *  - Ellipsis → period (long trailing pause)
 *  - Multiple spaces → single space (cleanup after replacements)
 */
export function sanitizeForTTS(text: string): string {
  return text
    // ── CRITICAL: Normalize pace unit spelling FIRST ────────────────────────────
    // The AI may use British spelling "kilometre" but we always say "kilometer"
    // in Polly audio. Do this BEFORE other pace replacements to avoid duplication.
    .replace(/per kilomet(?:re|er)s?/gi, 'per kilometer')
    
    // ── Pace notation — comprehensive conversion ──────────────────────────────
    // Three passes to catch every pattern GPT might produce:
    //
    // Pass 1: "M:SS minutes per kilometer" (AI mixes colon notation with spoken unit)
    //   e.g. "5:00 minutes per kilometer" → "5 minutes per kilometer"
    //   e.g. "5:20 minutes per kilometer" → "5 minutes and 20 seconds per kilometer"
    .replace(/(\d+):(\d{2})\s+minutes?\s+per\s+kilometer/gi, (_, m, s) => {
      const min = parseInt(m, 10);
      const sec = parseInt(s, 10);
      if (sec === 0) return `${min} minutes per kilometer`;
      return `${min} minutes and ${sec} seconds per kilometer`;
    })
    // Pass 2: "M:SS/km", "M:SS per km", "M:SS per kilometer"
    .replace(/(\d+):(\d{2})\s*(?:\/km|per\s*km|per\s*kilometer)\b/gi, (_, m, s) => {
      const min = parseInt(m, 10);
      const sec = parseInt(s, 10);
      if (sec === 0) return `${min} minutes per kilometer`;
      return `${min} minutes and ${sec} seconds per kilometer`;
    })
    // Pass 3: catch-all for any remaining M:SS in realistic running pace range (3:00–15:59).
    // Polly reads "5:00" as "five o'clock" — this ensures no colon notation survives.
    // Range 3–15 min/km covers elite sprinting to a brisk walk.
    .replace(/\b([3-9]|1[0-5]):([0-5]\d)\b/g, (_, m, s) => {
      const min = parseInt(m, 10);
      const sec = parseInt(s, 10);
      if (sec === 0) return `${min} minutes per kilometer`;
      return `${min} minutes and ${sec} seconds per kilometer`;
    })
    // "bpm" → "beats per minute"
    .replace(/(\d+)\s*bpm\b/gi, '$1 beats per minute')
    // "spm" → "steps per minute"
    .replace(/(\d+)\s*spm\b/gi, '$1 steps per minute')
    // "Xkm" or "X km" distances → "X kilometres" (keep decimals natural, e.g. "0.57km")
    .replace(/(\d+(?:\.\d+)?)\s*km\b/gi, (_, n) => {
      const val = parseFloat(n);
      return `${n} ${val === 1 ? 'kilometre' : 'kilometres'}`;
    })
    // ── Punctuation cleanup ───────────────────────────────────────────────────
    .replace(/;/g, '.')                   // Semicolon → period
    .replace(/\s*—\s*/g, ' ')            // Em-dash → space
    .replace(/\.\.\./g, '.')             // Ellipsis → single period
    .replace(/  +/g, ' ')               // Collapse multiple spaces
    .trim();
}

/**
 * Escape text for safe inclusion inside SSML markup.
 */
function escapeSsml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

// Raw Polly neural output is noticeably quieter than typical loudness-normalized
// music (e.g. Spotify), which made in-run coaching hard to hear at a music-friendly
// volume without blasting spoken audio. Boost via SSML <prosody volume> rather than
// simple post-gain, since Polly renders the boost as part of synthesis instead of
// digitally amplifying (and clipping) the finished waveform.
const TTS_VOLUME_BOOST_DB = "+6dB";

/**
 * Generate speech audio using AWS Polly Neural TTS
 *
 * @param text - Text to synthesize
 * @param accent - Coach accent (british, american, australian, irish, south_african, new_zealand)
 * @param gender - Voice gender (male or female)
 * @param tone - Optional tone instructions for speech (energetic, calm, professional, etc.)
 * @returns Buffer containing MP3 audio data
 */
export async function synthesizeSpeech(
  text: string,
  accent?: string,
  gender?: string,
  tone?: string
): Promise<Buffer> {
  if (!text || text.trim().length === 0) {
    throw new Error("Text content is required for TTS synthesis");
  }

  // Sanitize text before synthesis — removes commas and other characters
  // that cause unnatural pauses in Polly neural voices
  let enhancedText = sanitizeForTTS(text);

  const voice = pollyVoiceFor(accent, gender);
  const voiceId = voice.id;
  const languageCode = mapAccentToLanguageCode(accent);
  const region = getRegionForAccent(accent);
  const pollyClient = getPollyClient(region);

  const ssmlText = `<speak><prosody volume="${TTS_VOLUME_BOOST_DB}">${escapeSsml(enhancedText)}</prosody></speak>`;

  try {
    const command = new SynthesizeSpeechCommand({
      Text: ssmlText,
      TextType: "ssml",
      OutputFormat: "mp3",
      VoiceId: voiceId,
      Engine: voice.engine, // neural, or generative where Polly has no neural voice for the accent
      LanguageCode: languageCode,
    });

    const response = await pollyClient.send(command);

    if (!response.AudioStream) {
      throw new Error("No audio stream returned from Polly");
    }

    // Convert the response body to a buffer
    const chunks: Uint8Array[] = [];
    const reader = response.AudioStream.getReader?.() || response.AudioStream;

    if (reader instanceof ReadableStreamDefaultReader) {
      let result = await reader.read();
      while (!result.done) {
        chunks.push(result.value);
        result = await reader.read();
      }
    } else if (response.AudioStream instanceof Buffer) {
      chunks.push(new Uint8Array(response.AudioStream));
    } else if (response.AudioStream instanceof Uint8Array) {
      chunks.push(response.AudioStream);
    } else {
      // Fallback: convert to buffer
      const buffer = await streamToBuffer(response.AudioStream as any);
      return buffer;
    }

    // Combine chunks into single buffer
    const totalLength = chunks.reduce((acc, chunk) => acc + chunk.length, 0);
    const audioBuffer = Buffer.allocUnsafe(totalLength);
    let offset = 0;

    for (const chunk of chunks) {
      audioBuffer.set(chunk, offset);
      offset += chunk.length;
    }

    trackPollyCost(enhancedText, null);
    return audioBuffer;
  } catch (error: any) {
    console.error("Polly TTS synthesis error:", {
      text: text.substring(0, 100),
      accent,
      gender,
      voiceId: mapAccentToPollyVoice(accent, gender),
      error: error.message || error,
    });
    throw new Error(`Failed to synthesize speech with Polly: ${error.message}`);
  }
}

/**
 * Helper function to convert stream to buffer
 */
async function streamToBuffer(stream: any): Promise<Buffer> {
  const chunks: Buffer[] = [];

  return new Promise((resolve, reject) => {
    stream.on("data", (chunk: Buffer) => {
      chunks.push(chunk);
    });

    stream.on("end", () => {
      resolve(Buffer.concat(chunks));
    });

    stream.on("error", (error: Error) => {
      reject(error);
    });
  });
}

/**
 * Build TTS instructions for Polly (text enhancements based on tone)
 */
export function buildPollyTTSInstructions(
  tone?: string
): string {
  // Polly doesn't use instructions like OpenAI, but we can adjust
  // speech rate, pitch, etc. through SSML if needed in future
  if (!tone) return "";

  const instructions: Record<string, string> = {
    energetic: "Speak with high energy and enthusiasm",
    motivational: "Speak with inspiring and supportive tone",
    instructive: "Speak clearly with deliberate pacing for instructions",
    factual: "Speak in a straightforward, neutral tone",
    calm: "Speak in a relaxed, calm manner",
    professional: "Speak in a professional and confident tone",
    abrupt: "Speak in a direct, brief manner",
  };

  return instructions[tone] || "";
}

/**
 * Get available voices for a specific accent
 */
export function getAvailableVoices(accent: string): {
  male: string;
  female: string;
} {
  return { male: pollyVoiceFor(accent, "male").id, female: pollyVoiceFor(accent, "female").id };
}

/**
 * Check if Polly credentials are configured
 */
export function isPollyConfigured(): boolean {
  return !!(process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY);
}
