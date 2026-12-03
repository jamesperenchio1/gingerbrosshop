import { useEffect, useId, useRef, useState } from 'react';

const API_KEY = import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined;

const ENDPOINT = 'https://places.googleapis.com/v1/places:searchText';
const FIELD_MASK = 'places.displayName,places.formattedAddress,places.location';
const MIN_CHARS = 3;
const DEBOUNCE_MS = 350;

interface Suggestion {
  id: string;
  name: string;
  address: string;
}

// Google's terms do not allow storing Places results, so this cache is
// in-memory only and dies with the tab (same approach as Bangkok Transit).
const cache = new Map<string, Suggestion[]>();

interface AddressAutocompleteProps {
  id: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  /** BCP-47 language for results, e.g. "en" or "th". */
  language?: string;
  className?: string;
  describedBy?: string;
  invalid?: boolean;
  onBlur?: () => void;
}

/**
 * Address field with Google Places (Text Search, New) suggestions, biased to
 * Thailand. Falls back to a plain textarea when no API key is configured so
 * the form keeps working without the search.
 */
export default function AddressAutocomplete({
  id,
  value,
  onChange,
  placeholder,
  language = 'en',
  className = '',
  describedBy,
  invalid = false,
  onBlur,
}: AddressAutocompleteProps) {
  const listId = useId();
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [loading, setLoading] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const skipNextSearch = useRef(false);

  // Close on outside click / Escape-free path.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  useEffect(() => {
    if (!API_KEY) return;
    if (skipNextSearch.current) {
      skipNextSearch.current = false;
      return;
    }
    const query = value.trim();
    if (query.length < MIN_CHARS) {
      setSuggestions([]);
      setOpen(false);
      return;
    }

    const cached = cache.get(query.toLowerCase());
    if (cached) {
      setSuggestions(cached);
      setOpen(cached.length > 0);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true);
      try {
        const response = await fetch(ENDPOINT, {
          method: 'POST',
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/json',
            'X-Goog-Api-Key': API_KEY,
            'X-Goog-FieldMask': FIELD_MASK,
          },
          body: JSON.stringify({
            textQuery: query,
            languageCode: language === 'th' ? 'th' : 'en',
            regionCode: 'TH',
            pageSize: 5,
            // A rectangle around Thailand, because the circle bias caps at 50 km.
            locationBias: {
              rectangle: {
                low: { latitude: 5.5, longitude: 97.3 },
                high: { latitude: 20.5, longitude: 105.7 },
              },
            },
          }),
        });
        if (!response.ok) throw new Error(String(response.status));
        const data = (await response.json()) as {
          places?: Array<{
            displayName?: { text?: string };
            formattedAddress?: string;
          }>;
        };
        const results: Suggestion[] = (data.places ?? [])
          .map((place) => ({
            id: `${place.displayName?.text ?? ''}|${place.formattedAddress ?? ''}`,
            name: place.displayName?.text ?? '',
            address: place.formattedAddress ?? '',
          }))
          .filter((place) => place.address);
        if (cache.size > 60) cache.clear();
        cache.set(query.toLowerCase(), results);
        setSuggestions(results);
        setActiveIndex(-1);
        setOpen(results.length > 0);
      } catch (error) {
        if ((error as Error)?.name !== 'AbortError') {
          setSuggestions([]);
          setOpen(false);
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, DEBOUNCE_MS);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
      setLoading(false);
    };
  }, [value, language]);

  const choose = (suggestion: Suggestion) => {
    // Keep the venue name: Google usually returns the street address only,
    // and couriers need "Bentleys, 359/202 ..." to find the door.
    const label = suggestion.address
      .toLowerCase()
      .startsWith(suggestion.name.toLowerCase())
      ? suggestion.address
      : `${suggestion.name}, ${suggestion.address}`;
    skipNextSearch.current = true;
    onChange(label);
    setOpen(false);
    setActiveIndex(-1);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (!open || !suggestions.length) {
      if (event.key === 'Escape') setOpen(false);
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((index) => (index + 1) % suggestions.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((index) => (index <= 0 ? suggestions.length - 1 : index - 1));
    } else if (event.key === 'Enter' && activeIndex >= 0) {
      event.preventDefault();
      choose(suggestions[activeIndex]);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      setOpen(false);
      setActiveIndex(-1);
    }
  };

  if (!API_KEY) {
    return (
      <textarea
        id={id}
        rows={3}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onBlur={onBlur}
        placeholder={placeholder}
        aria-describedby={describedBy}
        aria-invalid={invalid || undefined}
        className={className}
      />
    );
  }

  return (
    <div ref={wrapRef} className="relative">
      <textarea
        id={id}
        rows={2}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={
          open && activeIndex >= 0 ? `${listId}-option-${activeIndex}` : undefined
        }
        aria-describedby={describedBy}
        aria-invalid={invalid || undefined}
        autoComplete="street-address"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onFocus={() => suggestions.length > 0 && setOpen(true)}
        onKeyDown={onKeyDown}
        onBlur={onBlur}
        placeholder={placeholder}
        className={`${className ?? ''} resize-none`}
      />
      {loading && (
        <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 font-body text-[11px] text-deep-brown/40">
          …
        </span>
      )}
      {open && (
        <ul
          id={listId}
          role="listbox"
          className="absolute z-30 mt-1.5 max-h-64 w-full overflow-auto rounded-xl border border-deep-brown/12 bg-cream py-1 text-left shadow-xl shadow-deep-brown/10"
        >
          {suggestions.map((suggestion, index) => (
            <li
              key={suggestion.id}
              id={`${listId}-option-${index}`}
              role="option"
              aria-selected={index === activeIndex}
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => choose(suggestion)}
              onMouseEnter={() => setActiveIndex(index)}
              className={`cursor-pointer px-4 py-2.5 font-body text-sm ${
                index === activeIndex ? 'bg-amber/20' : 'hover:bg-amber/10'
              }`}
            >
              <span className="block font-medium text-deep-brown">{suggestion.name}</span>
              <span className="block text-[12px] leading-snug text-earth">
                {suggestion.address}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
