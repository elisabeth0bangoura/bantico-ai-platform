"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ChevronDown, ChevronLeft, ChevronRight, Search } from "lucide-react";
import { CircleFlag } from "react-circle-flags";

type LocationLevel =
  | "global"
  | "country"
  | "state"
  | "city"
  | "postalCode"
  | "empty";

export type LocationFilterOption = {
  label: string;
  value: string;
  level: LocationLevel;
  eyebrow?: string;
  country?: string;
  countryCode?: string;
  state?: string;
  city?: string;
  postalCode?: string;
  icon?: ReactNode;
  triggerIcon?: ReactNode;
  children?: LocationFilterOption[];
  disabled?: boolean;
};

type CountryState = {
  name: string;
  state_code?: string;
};

type CountryRecord = {
  name: string;
  iso2?: string;
  iso3?: string;
  states?: CountryState[];
};

type PostalRecord = {
  postalCode?: string;
  placeName?: string;
  adminName1?: string;
  adminName2?: string;
  countryCode?: string;
};

const FILTER_MENU_EASE = [0.22, 1, 0.36, 1] as const;
const COUNTRIES_NOW_BASE_URL = "https://countriesnow.space/api/v0.1";

const DOT_COLORS = [
  "#B2E4B8",
  "#A7DDEE",
  "#EFBBA7",
  "#CBB0E0",
  "#ECAFC6",
  "#C7D1F2",
  "#BDE4DD",
];

const FALLBACK_COUNTRIES: CountryRecord[] = [
  {
    name: "Germany",
    iso2: "DE",
    states: [{ name: "Hessen" }, { name: "Berlin" }, { name: "Bayern" }],
  },
  {
    name: "United States",
    iso2: "US",
    states: [{ name: "California" }, { name: "New York" }, { name: "Texas" }],
  },
  {
    name: "Singapore",
    iso2: "SG",
    states: [],
  },
  {
    name: "United Kingdom",
    iso2: "GB",
    states: [{ name: "England" }, { name: "Scotland" }, { name: "Wales" }],
  },
];

const FALLBACK_CITY_BY_COUNTRY: Record<string, string[]> = {
  Singapore: ["Singapore"],
};

const FALLBACK_CITY_BY_STATE: Record<string, string[]> = {
  "Germany:Hessen": ["Frankfurt am Main", "Wiesbaden", "Darmstadt"],
  "Germany:Berlin": ["Berlin"],
  "Germany:Bayern": ["Munich", "Nuremberg"],
  "United States:California": ["Los Angeles", "San Francisco", "San Diego"],
  "United States:New York": ["New York City", "Buffalo"],
  "United States:Texas": ["Austin", "Dallas", "Houston"],
  "United Kingdom:England": ["London", "Manchester", "Birmingham"],
  "United Kingdom:Scotland": ["Edinburgh", "Glasgow"],
  "United Kingdom:Wales": ["Cardiff", "Swansea"],
};

const FALLBACK_POSTAL_BY_CITY: Record<string, string[]> = {
  "DE:Frankfurt am Main": [
    "60311 Frankfurt Innenstadt",
    "60313 Frankfurt Innenstadt",
    "60325 Frankfurt Westend",
    "60594 Frankfurt Sachsenhausen",
  ],
  "SG:Singapore": ["018956 Singapore", "049315 Singapore", "238839 Singapore"],
  "US:Los Angeles": [
    "90001 Los Angeles",
    "90012 Los Angeles",
    "90024 Los Angeles",
  ],
  "US:San Francisco": [
    "94102 San Francisco",
    "94103 San Francisco",
    "94107 San Francisco",
  ],
  "GB:London": ["SW1A London", "EC1A London", "W1A London"],
};

function cleanText(value: unknown) {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}

function dotColor(seed: string) {
  let hash = 0;
  for (let index = 0; index < seed.length; index += 1) {
    hash = (hash + seed.charCodeAt(index) * (index + 1)) % DOT_COLORS.length;
  }
  return DOT_COLORS[hash] ?? DOT_COLORS[0];
}

function SmallDot({ color }: { color: string }) {
  return (
    <span
      className="h-2 w-2 shrink-0 rounded-full"
      style={{ backgroundColor: color }}
    />
  );
}

function CountryFlagIcon({
  name,
  countryCode,
  size = 18,
}: {
  name: string;
  countryCode?: string;
  size?: number;
}) {
  if (!countryCode) return <SmallDot color={dotColor(name)} />;

  return (
    <span
      title={name}
      className="inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full border border-white bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.08)]"
      style={{ width: size, height: size }}
    >
      <CircleFlag
        countryCode={countryCode.toLowerCase()}
        height={String(size)}
        alt={name}
        className="block rounded-full object-cover"
        style={{ width: size, height: size }}
      />
    </span>
  );
}

function LocationFlagStack() {
  return (
    <span className="flex shrink-0 items-center -space-x-1">
      {[
        { name: "Germany", countryCode: "de" },
        { name: "United States", countryCode: "us" },
        { name: "Singapore", countryCode: "sg" },
      ].map((location) => (
        <CountryFlagIcon
          key={location.countryCode}
          name={location.name}
          countryCode={location.countryCode}
          size={18}
        />
      ))}
    </span>
  );
}

function isSameOption(a: LocationFilterOption, b: LocationFilterOption) {
  return a.level === b.level && a.value === b.value;
}

function uniqueOptions(items: LocationFilterOption[]) {
  const result: LocationFilterOption[] = [];

  items.forEach((item) => {
    if (!item.value && item.level !== "empty") return;
    if (result.some((existing) => isSameOption(existing, item))) return;
    result.push(item);
  });

  return result;
}

function toCountryOption(country: CountryRecord): LocationFilterOption {
  const name = cleanText(country.name);
  const countryCode = cleanText(country.iso2).toUpperCase();

  return {
    label: name,
    value: name,
    level: "country",
    country: name,
    countryCode,
    eyebrow: "Country",
    icon: <CountryFlagIcon name={name} countryCode={countryCode} />,
    triggerIcon: <CountryFlagIcon name={name} countryCode={countryCode} />,
  };
}

function toStateOption(country: LocationFilterOption, stateName: string) {
  return {
    label: stateName,
    value: `${country.country}:${stateName}`,
    level: "state" as const,
    country: country.country,
    countryCode: country.countryCode,
    state: stateName,
    eyebrow: country.country === "Germany" ? "Bundesland" : "State / Region",
    icon: <SmallDot color={dotColor(stateName)} />,
  };
}

function toCityOption(parent: LocationFilterOption, cityName: string) {
  return {
    label: cityName,
    value: `${parent.country}:${parent.state ?? ""}:${cityName}`,
    level: "city" as const,
    country: parent.country,
    countryCode: parent.countryCode,
    state: parent.state,
    city: cityName,
    eyebrow: "City",
    icon: <SmallDot color={dotColor(cityName)} />,
  };
}

function toPostalOption(city: LocationFilterOption, postalLabel: string) {
  const postalCode = postalLabel.split(" ")[0] ?? postalLabel;

  return {
    label: postalLabel,
    value: `${city.country}:${city.state ?? ""}:${city.city}:${postalLabel}`,
    level: "postalCode" as const,
    country: city.country,
    countryCode: city.countryCode,
    state: city.state,
    city: city.city,
    postalCode,
    eyebrow: "PLZ / ZIP",
    icon: <SmallDot color={dotColor(postalLabel)} />,
  };
}

function allOptionFor(option: LocationFilterOption): LocationFilterOption {
  if (option.level === "country") {
    return {
      ...option,
      label: `All ${option.country}`,
      value: option.country || option.value,
      eyebrow: "Country",
      children: undefined,
    };
  }

  if (option.level === "state") {
    return {
      ...option,
      label: `All ${option.state}`,
      value: `${option.country}:${option.state}`,
      eyebrow: option.country === "Germany" ? "Bundesland" : "State / Region",
      children: undefined,
    };
  }

  return {
    ...option,
    label: `All ${option.city}`,
    value: `${option.country}:${option.state ?? ""}:${option.city}`,
    eyebrow: "City",
    children: undefined,
  };
}

async function getJson<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, options);
  if (!response.ok) throw new Error(`Request failed: ${response.status}`);
  return (await response.json()) as T;
}

async function fetchCountries(): Promise<CountryRecord[]> {
  const json = await getJson<{
    error?: boolean;
    data?: CountryRecord[];
  }>(`${COUNTRIES_NOW_BASE_URL}/countries/states`);

  if (!Array.isArray(json.data)) return FALLBACK_COUNTRIES;

  return json.data
    .map((country) => ({
      name: cleanText(country.name),
      iso2: cleanText(country.iso2).toUpperCase(),
      iso3: cleanText(country.iso3).toUpperCase(),
      states: Array.isArray(country.states)
        ? country.states
            .map((state) => ({
              name: cleanText(state.name),
              state_code: cleanText(state.state_code),
            }))
            .filter((state) => state.name)
        : [],
    }))
    .filter((country) => country.name)
    .sort((a, b) => a.name.localeCompare(b.name));
}

async function postCountriesNow<T>(path: string, body: Record<string, string>) {
  const json = await getJson<{
    error?: boolean;
    data?: T;
  }>(`${COUNTRIES_NOW_BASE_URL}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  return json.data;
}

async function fetchCountryCities(country: string) {
  const fallback = FALLBACK_CITY_BY_COUNTRY[country] ?? [];

  try {
    const data = await postCountriesNow<string[]>("/countries/cities", {
      country,
    });

    if (!Array.isArray(data)) return fallback;
    return data
      .map(cleanText)
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b));
  } catch {
    return fallback;
  }
}

async function fetchStateCities(country: string, state: string) {
  const fallback = FALLBACK_CITY_BY_STATE[`${country}:${state}`] ?? [];

  try {
    const data = await postCountriesNow<string[]>("/countries/state/cities", {
      country,
      state,
    });

    if (!Array.isArray(data)) return fallback;
    return data
      .map(cleanText)
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b));
  } catch {
    return fallback;
  }
}

async function fetchPostalCodes({
  countryCode,
  city,
  geonamesUsername,
}: {
  countryCode?: string;
  city?: string;
  geonamesUsername?: string;
}) {
  const cleanCountryCode = cleanText(countryCode).toUpperCase();
  const cleanCity = cleanText(city);
  const fallback =
    FALLBACK_POSTAL_BY_CITY[`${cleanCountryCode}:${cleanCity}`] ?? [];

  if (!cleanCountryCode || !cleanCity || !geonamesUsername) return fallback;

  try {
    const params = new URLSearchParams({
      country: cleanCountryCode,
      placename: cleanCity,
      maxRows: "80",
      username: geonamesUsername,
    });

    const data = await getJson<{ postalCodes?: PostalRecord[] }>(
      `https://api.geonames.org/postalCodeSearchJSON?${params.toString()}`,
    );

    const labels = (data.postalCodes ?? [])
      .map((item) => {
        const code = cleanText(item.postalCode);
        const place = cleanText(item.placeName) || cleanCity;
        return code ? `${code} ${place}` : "";
      })
      .filter(Boolean);

    return labels.length ? Array.from(new Set(labels)) : fallback;
  } catch {
    return fallback;
  }
}

function findSelectedOption(
  value: string,
  rootItems: LocationFilterOption[],
  trail: LocationFilterOption[],
  lastSelectedOption: LocationFilterOption | null,
) {
  if (lastSelectedOption?.value === value) return lastSelectedOption;

  const allItems = [
    ...rootItems,
    ...trail,
    ...trail.flatMap((item) => item.children ?? []),
  ];

  return allItems.find((item) => item.value === value) ?? null;
}

export default function HeaderLocationSelect({
  label = "Location",
  value,
  onChange,
  geonamesUsername = process.env.NEXT_PUBLIC_GEONAMES_USERNAME,
  className = "",
}: {
  label?: string;
  value: string;
  onChange: (option: LocationFilterOption) => void;
  geonamesUsername?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [countries, setCountries] =
    useState<CountryRecord[]>(FALLBACK_COUNTRIES);
  const [countriesLoading, setCountriesLoading] = useState(false);
  const [trail, setTrail] = useState<LocationFilterOption[]>([]);
  const [search, setSearch] = useState("");
  const [loadingLabel, setLoadingLabel] = useState("");
  const [lastSelectedOption, setLastSelectedOption] =
    useState<LocationFilterOption | null>(null);

  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const hasFetchedCountriesRef = useRef(false);

  const rootItems = useMemo<LocationFilterOption[]>(() => {
    const globalOption: LocationFilterOption = {
      label: "Global",
      value: "Global",
      level: "global",
      eyebrow: "Everywhere",
      icon: <LocationFlagStack />,
      triggerIcon: <LocationFlagStack />,
    };

    return uniqueOptions([globalOption, ...countries.map(toCountryOption)]);
  }, [countries]);

  const selectedOption =
    findSelectedOption(value, rootItems, trail, lastSelectedOption) ??
    rootItems[0];

  const currentParent = trail[trail.length - 1] ?? null;
  const currentItems = currentParent?.children ?? rootItems;

  const visibleItems = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return currentItems;

    return currentItems.filter((item) => {
      return (
        item.label.toLowerCase().includes(query) ||
        item.value.toLowerCase().includes(query) ||
        item.eyebrow?.toLowerCase().includes(query) ||
        item.postalCode?.toLowerCase().includes(query)
      );
    });
  }, [currentItems, search]);

  useEffect(() => {
    if (!open || hasFetchedCountriesRef.current) return;

    let cancelled = false;
    setCountriesLoading(true);

    fetchCountries()
      .then((nextCountries) => {
        if (cancelled) return;
        setCountries(nextCountries.length ? nextCountries : FALLBACK_COUNTRIES);
        hasFetchedCountriesRef.current = true;
      })
      .catch(() => {
        if (cancelled) return;
        setCountries(FALLBACK_COUNTRIES);
      })
      .finally(() => {
        if (!cancelled) setCountriesLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (!wrapperRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    }

    function handleEscape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;

      if (trail.length > 0) {
        setTrail((prev) => prev.slice(0, -1));
        setSearch("");
        return;
      }

      setOpen(false);
    }

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleEscape);

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [trail.length]);

  function resetMenu() {
    setTrail([]);
    setSearch("");
    setLoadingLabel("");
  }

  function goBack() {
    setTrail((prev) => prev.slice(0, -1));
    setSearch("");
    setLoadingLabel("");
  }

  function selectOption(option: LocationFilterOption) {
    if (option.disabled) return;

    setLastSelectedOption(option);
    onChange(option);
    setOpen(false);
  }

  async function handleCountry(option: LocationFilterOption) {
    const country = countries.find((item) => item.name === option.country);
    const states = country?.states ?? [];

    setLoadingLabel(option.label);

    if (states.length > 0) {
      const children = [
        allOptionFor(option),
        ...states
          .map((state) => cleanText(state.name))
          .filter(Boolean)
          .sort((a, b) => a.localeCompare(b))
          .map((stateName) => toStateOption(option, stateName)),
      ];

      setTrail((prev) => [...prev, { ...option, children }]);
      setSearch("");
      setLoadingLabel("");
      return;
    }

    const cities = await fetchCountryCities(option.country || option.label);

    const children = [
      allOptionFor(option),
      ...cities.map((city) => toCityOption(option, city)),
    ];

    setTrail((prev) => [...prev, { ...option, children }]);
    setSearch("");
    setLoadingLabel("");
  }

  async function handleState(option: LocationFilterOption) {
    setLoadingLabel(option.label);

    const cities = await fetchStateCities(
      option.country || "",
      option.state || "",
    );
    const children = [
      allOptionFor(option),
      ...cities.map((city) => toCityOption(option, city)),
    ];

    setTrail((prev) => [...prev, { ...option, children }]);
    setSearch("");
    setLoadingLabel("");
  }

  async function handleCity(option: LocationFilterOption) {
    setLoadingLabel(option.label);

    const postalCodes = await fetchPostalCodes({
      countryCode: option.countryCode,
      city: option.city,
      geonamesUsername,
    });

    const children: LocationFilterOption[] = [
      allOptionFor(option),
      ...postalCodes.map((postalCode) => toPostalOption(option, postalCode)),
    ];

 
    setTrail((prev) => [...prev, { ...option, children }]);
    setSearch("");
    setLoadingLabel("");
  }

  async function handleItemClick(option: LocationFilterOption) {
    if (option.disabled) return;

    if (option.level === "global" || option.level === "postalCode") {
      selectOption(option);
      return;
    }

    if (option.label.startsWith("All ")) {
      selectOption(option);
      return;
    }

    if (option.level === "country") {
      await handleCountry(option);
      return;
    }

    if (option.level === "state") {
      await handleState(option);
      return;
    }

    if (option.level === "city") {
      await handleCity(option);
    }
  }

  const loading = countriesLoading || Boolean(loadingLabel);

  return (
    <div ref={wrapperRef} className={`relative inline-block ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="inline-flex h-8 items-center gap-2 rounded-[8px] border border-black/[0.07] bg-white px-3 text-[13px] font-medium tracking-[-0.01em] text-[#2B2B2B] shadow-[0_1px_1px_rgba(0,0,0,0.02)] transition hover:bg-[#FAFAFA]"
      >
        {selectedOption?.triggerIcon || selectedOption?.icon ? (
          <span className="shrink-0 text-black/35">
            {selectedOption.triggerIcon ?? selectedOption.icon}
          </span>
        ) : null}

        <span className="text-black/36">{label}</span>
        <span className="max-w-[150px] truncate">
          {selectedOption?.label ?? value}
        </span>

        <ChevronDown className="h-3.5 w-3.5 text-black/35" strokeWidth={2} />
      </button>

      <AnimatePresence
        initial={false}
        onExitComplete={() => {
          if (!open) resetMenu();
        }}
      >
        {open ? (
          <motion.div
            key="location-menu"
            role="presentation"
            className="absolute right-0 top-[calc(100%+8px)] z-50 w-[286px] overflow-hidden rounded-[14px] border border-black/[0.07] bg-white p-1 shadow-[0_18px_55px_rgba(0,0,0,0.13)]"
            initial={{
              opacity: 0,
              y: -6,
              scale: 0.965,
              filter: "blur(4px)",
            }}
            animate={{
              opacity: 1,
              y: 0,
              scale: 1,
              filter: "blur(0px)",
            }}
            exit={{
              opacity: 0,
              y: -5,
              scale: 0.97,
              filter: "blur(4px)",
            }}
            transition={{
              duration: 0.24,
              ease: FILTER_MENU_EASE,
            }}
            style={{ transformOrigin: "top right" }}
          >
            <AnimatePresence initial={false} mode="wait">
              <motion.div
                key={currentParent?.value ?? "location-root"}
                initial={{
                  opacity: 0,
                  x: currentParent ? 8 : -8,
                  filter: "blur(3px)",
                }}
                animate={{
                  opacity: 1,
                  x: 0,
                  filter: "blur(0px)",
                }}
                exit={{
                  opacity: 0,
                  x: currentParent ? -8 : 8,
                  filter: "blur(3px)",
                }}
                transition={{
                  duration: 0.2,
                  ease: FILTER_MENU_EASE,
                }}
              >
                <div className="flex items-center gap-2 px-2 pb-1 pt-2">
                  {trail.length > 0 ? (
                    <button
                      type="button"
                      onClick={goBack}
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] text-black/45 transition hover:bg-[#F6F6F6] hover:text-[#181925]"
                      aria-label="Back"
                    >
                      <ChevronLeft className="h-4 w-4" strokeWidth={1.8} />
                    </button>
                  ) : null}

                  <div className="min-w-0">
                    <div className="text-[12px] font-semibold tracking-[-0.01em] text-[#181925]">
                      {currentParent?.label ?? label}
                    </div>

                    {trail.length > 0 ? (
                      <div className="truncate text-[11px] font-medium text-black/35">
                        {trail.map((item) => item.label).join(" / ")}
                      </div>
                    ) : null}
                  </div>
                </div>

                <div className="relative px-2 py-1">
                  <Search
                    className="pointer-events-none absolute left-5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-black/30"
                    strokeWidth={1.8}
                  />

                  <input
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder={
                      currentParent ? "Search location" : "Search country"
                    }
                    autoComplete="off"
                    spellCheck={false}
                    className="h-8 w-full rounded-[8px] bg-[#F5F5F5] pl-8 pr-3 text-[13px] font-medium text-[#181925] outline-none placeholder:text-black/30 focus:ring-2 focus:ring-[#4F3BF4]/20"
                  />
                </div>

                <div className="max-h-[310px] overflow-y-auto py-1 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
                  {loading ? (
                    <div className="px-3 py-3 text-[13px] font-medium text-black/35">
                      Loading {loadingLabel || "locations"}…
                    </div>
                  ) : null}

                  {!loading &&
                    visibleItems.map((option) => {
                      const active = option.value === value;
                      const hasChildren =
                        !option.disabled &&
                        !option.label.startsWith("All ") &&
                        ["country", "state", "city"].includes(option.level);

                      return (
                        <button
                          key={`${option.value}-${option.label}`}
                          type="button"
                          onClick={() => handleItemClick(option)}
                          disabled={option.disabled}
                          className="flex min-h-9 w-full items-center justify-between gap-3 rounded-[10px] px-3 py-2 text-left text-[13px] font-medium tracking-[-0.01em] text-[#181925] transition hover:bg-[#F6F6F6] disabled:cursor-not-allowed disabled:text-black/30 disabled:hover:bg-transparent"
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            {option.icon ? (
                              <span className="shrink-0">{option.icon}</span>
                            ) : null}

                            <span className="min-w-0">
                              <span className="block truncate">
                                {option.label}
                              </span>

                              {option.eyebrow ? (
                                <span className="block truncate text-[11px] font-medium text-black/35">
                                  {option.eyebrow}
                                </span>
                              ) : null}
                            </span>
                          </span>

                          {hasChildren ? (
                            <ChevronRight
                              className="h-4 w-4 shrink-0 text-black/30"
                              strokeWidth={1.8}
                            />
                          ) : active ? (
                            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#181925]" />
                          ) : null}
                        </button>
                      );
                    })}

                  {!loading && visibleItems.length === 0 ? (
                    <div className="px-3 py-3 text-[13px] font-medium text-black/35">
                      No locations found
                    </div>
                  ) : null}
                </div>
              </motion.div>
            </AnimatePresence>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
