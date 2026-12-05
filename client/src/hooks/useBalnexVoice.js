
import { useCallback, useEffect, useRef, useState } from "react";

const LANGUAGE_OPTIONS = {
  en: { label: "English", code: "en-IN" },
  ml: { label: "മലയാളം", code: "ml-IN" },
};

export function useBalnexVoice({ onTranscript } = {}) {
  const recognitionRef = useRef(null);
  const onTranscriptRef = useRef(onTranscript);

  const [language, setLanguage] = useState("en");
  const [isListening, setIsListening] = useState(false);
  const [voiceSupported, setVoiceSupported] = useState(false);
  const [voiceError, setVoiceError] = useState("");
  const [interimTranscript, setInterimTranscript] = useState("");
  const [voiceEnabled, setVoiceEnabled] = useState(false);

  useEffect(() => {
    onTranscriptRef.current = onTranscript;
  }, [onTranscript]);

  useEffect(() => {
    const SpeechRecognition =
      window.SpeechRecognition || window.webkitSpeechRecognition;

    setVoiceSupported(Boolean(SpeechRecognition));

    return () => {
      recognitionRef.current?.abort();
      window.speechSynthesis?.cancel();
    };
  }, []);

  const stopListening = useCallback(() => {
    recognitionRef.current?.stop();
  }, []);

  const startListening = useCallback(() => {
    const SpeechRecognition =
      window.SpeechRecognition || window.webkitSpeechRecognition;

    if (!SpeechRecognition) {
      setVoiceError(
        "Speech recognition is not supported in this browser. Please type your message."
      );
      return;
    }

    if (recognitionRef.current) {
      recognitionRef.current.abort();
      recognitionRef.current = null;
    }

    setVoiceError("");
    setInterimTranscript("");

    const recognition = new SpeechRecognition();

    recognition.lang = LANGUAGE_OPTIONS[language].code;
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;

    recognition.onstart = () => {
      setIsListening(true);
    };

    recognition.onresult = (event) => {
      let finalText = "";
      let interimText = "";

      for (let i = event.resultIndex; i < event.results.length; i++) {
        const transcript = event.results[i][0].transcript;

        if (event.results[i].isFinal) {
          finalText += transcript;
        } else {
          interimText += transcript;
        }
      }

      setInterimTranscript(interimText);

      if (finalText.trim()) {
        onTranscriptRef.current?.(finalText.trim());
        setInterimTranscript("");
      }
    };

    recognition.onerror = (event) => {
      const messages = {
        "not-allowed": "Microphone permission was denied.",
        "service-not-allowed": "The browser speech service is unavailable.",
        "no-speech": "No speech detected. Please try again.",
        "audio-capture": "No microphone was detected.",
        network: "Speech recognition network error. Please try again.",
      };

      setVoiceError(
        messages[event.error] || `Speech recognition error: ${event.error}`
      );
    };

    recognition.onend = () => {
      setIsListening(false);
      setInterimTranscript("");
      recognitionRef.current = null;
    };

    recognitionRef.current = recognition;

    try {
      recognition.start();
    } catch (error) {
      setVoiceError("Could not start the microphone. Please try again.");
      setIsListening(false);
      recognitionRef.current = null;
    }
  }, [language]);

  // `always` reads it even when "Read answers aloud" is off, for the Read
  // aloud button on an answer.
  const speak = useCallback((text, { always = false } = {}) => {
    if ((!voiceEnabled && !always) || !("speechSynthesis" in window) || !text?.trim()) {
      return;
    }

    window.speechSynthesis.cancel();

    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = LANGUAGE_OPTIONS[language].code;
    utterance.rate = 1;
    utterance.pitch = 1;

    const voices = window.speechSynthesis.getVoices();
    const matchingVoice = voices.find((voice) =>
      voice.lang.toLowerCase().startsWith(language === "ml" ? "ml" : "en")
    );

    if (matchingVoice) {
      utterance.voice = matchingVoice;
    }

    window.speechSynthesis.speak(utterance);
  }, [language, voiceEnabled]);

  const stopSpeaking = useCallback(() => {
    window.speechSynthesis?.cancel();
  }, []);

  return {
    language,
    setLanguage,
    isListening,
    voiceSupported,
    voiceError,
    interimTranscript,
    startListening,
    stopListening,
    voiceEnabled,
    setVoiceEnabled,
    speak,
    stopSpeaking,
  };
}
