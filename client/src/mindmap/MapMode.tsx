// The map inside the 3D page: a 3D / Map switch over the space, and the map
// drawn over it when "Map" is on (address ends in #map). The cube flattens
// into the map the first time it opens.

import { useEffect, useState } from "react";
import { App as MapApp } from "./App";
import "../common/theme.css";
import "./map.css";

const isMap = () => location.hash === "#map";

/** Opens the map inside the 3D page. */
export const openMap = () => {
  location.hash = "map";
};

/** Back to the 3D space, without leaving "#" in the address. */
const closeMapHash = () => history.replaceState(null, "", location.pathname + location.search);

export function MapMode() {
  const [open, setOpen] = useState(isMap);
  useEffect(() => {
    const on = () => setOpen(isMap());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  const closeMap = () => {
    closeMapHash();
    setOpen(false);
  };
  return (
    <>
      {open ? <MapApp embedded /> : null}
      <div className="mm-switch" role="tablist" aria-label="View">
        <button type="button" role="tab" aria-selected={!open} className={open ? "" : "on"} onClick={closeMap}>
          3D
        </button>
        <button type="button" role="tab" aria-selected={open} className={open ? "on" : ""} onClick={openMap}>
          Map
        </button>
      </div>
    </>
  );
}
