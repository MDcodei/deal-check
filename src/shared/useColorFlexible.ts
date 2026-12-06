import { useCallback, useEffect, useState } from "react";
import { getSettings, updateSettings } from "./storage";

/** The "Color is flexible" setting, shared by the side panel and Settings page. */
export function useColorFlexible(): [boolean, (v: boolean) => void] {
  const [value, setValue] = useState(false);
  useEffect(() => {
    getSettings().then((s) => setValue(s.colorFlexible));
    const onChange = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === "local" && changes.settings) setValue(!!(changes.settings.newValue as { colorFlexible?: boolean })?.colorFlexible);
    };
    chrome.storage.onChanged.addListener(onChange);
    return () => chrome.storage.onChanged.removeListener(onChange);
  }, []);
  const set = useCallback((v: boolean) => {
    setValue(v);
    void updateSettings({ colorFlexible: v });
  }, []);
  return [value, set];
}
