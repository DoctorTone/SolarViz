import { useEffect } from "react";
import Terrain from "./Terrain";
import useSolar from "../state/store";
import ViewpointMarkers from "./ViewpointMarkers";
// import Grid from "./Grid";
import { hedgerows } from "../state/hedgerowData";
import HedgeRow from "./HedgeRow";
import { pvParcels } from "../state/parcelData";
import Panels from "./Panels";
import { treeData } from "../state/treeData";
import Trees from "./Trees";
import Buildings from "./Buildings";
// import CoordinatePicker from "./CoordinatePicker";
import WaypointMarkers from "./WaypointMarkers";

// Debug: ?hide=terrain,hedges,trees,panels,buildings hides those groups to measure
// their render cost. Components stay mounted (terrain still supplies heights and
// signals load); only drawing is skipped.
const HIDDEN = new Set(
  typeof window !== "undefined"
    ? (new URLSearchParams(window.location.search).get("hide") ?? "")
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean)
    : [],
);
const show = (name: string) => !HIDDEN.has(name);

const Scene = () => {
  const loadData = useSolar((state) => state.loadData);
  const loaded = useSolar((state) => state.loaded);
  const season = useSolar((state) => state.currentSeason);
  const developmentVisible = useSolar((s) => s.developmentVisible);

  useEffect(() => {
    if (!loaded) {
      loadData();
    }
  }, [loaded]);

  return (
    <>
      {loaded ? (
        <>
          <group visible={show("terrain")}>
            <Terrain />
          </group>
          <ViewpointMarkers />
          {/* <Grid /> */}
          <group visible={show("hedges")}>
            {hedgerows.map((h) => (
              <HedgeRow key={h.id} hedge={h} />
            ))}
          </group>
          <group visible={show("panels")}>
            {developmentVisible &&
              pvParcels.map((p) => <Panels key={p.id} parcel={p.boundary} />)}
          </group>
          <group visible={show("trees")}>
            <Trees trees={treeData} season={season} />
          </group>
          <group visible={show("buildings")}>
            <Buildings />
          </group>
          {/* <CoordinatePicker terrainRef={null} /> */}
          <WaypointMarkers />
        </>
      ) : null}
    </>
  );
};

export default Scene;
