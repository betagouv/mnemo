import { IfcParser } from "@ifc-lite/parser";
import type { DataTableField } from "@mnemo/contracts/data-tables";
import { ServerEntityIndex } from "@ifc-lite/server-client";
import { expect, it } from "vitest";

import { createIfcBimIndex } from "../loading/bim-index";
import { ElementTables } from "./element-table";
import { createServerDataStore } from "../loading/server-data-store";

const storey: DataTableField = { source: "location", set: "", name: "Storey" };
const name: DataTableField = { source: "attribute", set: "", name: "Name" };
const height: DataTableField = {
  source: "quantity",
  set: "BaseQuantities",
  name: "Height",
};
const width: DataTableField = {
  source: "attribute",
  set: "",
  name: "OverallWidth",
};
const protection: DataTableField = {
  source: "property",
  set: "Patrimoine",
  name: "Protection",
};
const external: DataTableField = {
  source: "property",
  set: "Pset_DoorCommon",
  name: "IsExternal",
};

/** A storey with sixty doors. Only the last one has a heritage property. */
async function model(
  assetId: string,
  millimetres: boolean,
  {
    upperStorey = "R+1",
    heightSet = "BaseQuantities",
    sceneElevation = (elevation: number) => elevation,
  } = {},
) {
  const metre = millimetres ? 1000 : 1;
  const guid = (id: number) => `'${String(id).padStart(22, "0")}'`;
  const doors = Array.from({ length: 60 }, (_, index) => 100 + index);
  const refs = doors.map((id) => `#${id}`).join(",");
  const lines = [
    `#1=IFCPROJECT(${guid(1)},$,'Projet',$,$,$,$,$,#3);`,
    `#2=IFCSIUNIT(*,.LENGTHUNIT.,${millimetres ? ".MILLI." : "$"},.METRE.);`,
    `#3=IFCUNITASSIGNMENT((#2));`,
    `#4=IFCBUILDING(${guid(4)},$,'Aile nord',$,$,$,$,$,$,$,$,$);`,
    `#5=IFCBUILDINGSTOREY(${guid(5)},$,'RDC',$,$,$,$,$,$,0.);`,
    `#6=IFCRELAGGREGATES(${guid(6)},$,$,$,#1,(#4));`,
    `#7=IFCRELAGGREGATES(${guid(7)},$,$,$,#4,(#5));`,
    `#8=IFCRELCONTAINEDINSPATIALSTRUCTURE(${guid(8)},$,$,$,(${refs}),#5);`,
    `#9=IFCSPACE(${guid(9)},$,'101',$,$,$,$,'Accueil',.ELEMENT.,$,$);`,
    `#10=IFCRELAGGREGATES(${guid(10)},$,$,$,#5,(#9));`,
    `#11=IFCFURNITURE(${guid(11)},$,'Banc',$,$,$,$,$,$);`,
    `#12=IFCRELCONTAINEDINSPATIALSTRUCTURE(${guid(12)},$,$,$,(#11),#9);`,
    `#13=IFCROOF(${guid(13)},$,'Toiture',$,$,$,$,$,$);`,
    `#14=IFCRELCONTAINEDINSPATIALSTRUCTURE(${guid(14)},$,$,$,(#13),#4);`,
    `#15=IFCBUILDINGSTOREY(${guid(15)},$,'${upperStorey}',$,$,$,$,$,$,${3 * metre}.);`,
    `#16=IFCRELAGGREGATES(${guid(16)},$,$,$,#4,(#15));`,
    ...doors.map(
      (id) =>
        `#${id}=IFCDOOR(${guid(id)},$,'Porte ${id}',$,$,$,$,$,${2 * metre}.,${(0.9 * metre).toFixed(1)},$,$,$);`,
    ),
    `#200=IFCPROPERTYSINGLEVALUE('IsExternal',$,IFCBOOLEAN(.T.),$);`,
    `#201=IFCPROPERTYSET(${guid(201)},$,'Pset_DoorCommon',$,(#200));`,
    `#202=IFCDOORTYPE(${guid(202)},$,'Type',$,$,(#201),$,$,$,.DOOR.,.NOTDEFINED.,$,$);`,
    `#203=IFCRELDEFINESBYTYPE(${guid(203)},$,$,$,(${refs}),#202);`,
    `#204=IFCPROPERTYSINGLEVALUE('Protection',$,IFCLABEL('Classé'),$);`,
    `#205=IFCPROPERTYSET(${guid(205)},$,'Patrimoine',$,(#204));`,
    `#206=IFCRELDEFINESBYPROPERTIES(${guid(206)},$,$,$,(#159),#205);`,
    `#207=IFCQUANTITYLENGTH('Height',$,$,${2 * metre}.,$);`,
    `#208=IFCELEMENTQUANTITY(${guid(208)},$,'${heightSet}',$,$,(#207));`,
    `#209=IFCRELDEFINESBYPROPERTIES(${guid(209)},$,$,$,(${refs}),#208);`,
  ];
  const source = new TextEncoder().encode(
    [
      "ISO-10303-21;\nHEADER;",
      "FILE_DESCRIPTION((''),'2;1');\nFILE_NAME('','',(''),(''),'','','');",
      "FILE_SCHEMA(('IFC4'));\nENDSEC;\nDATA;",
      ...lines,
      "ENDSEC;\nEND-ISO-10303-21;",
    ].join("\n"),
  );
  const store = await new IfcParser().parseColumnar(source.buffer);
  return {
    assetId,
    store,
    bimIndex: createIfcBimIndex(store, []),
    sceneElevation,
  };
}

function tables(...models: Awaited<ReturnType<typeof model>>[]) {
  return new ElementTables({
    models: () => models,
    modelName: (assetId) => `${assetId}.ifc`,
  });
}

const doors = { ifcClasses: ["IfcDoor"], assetIds: null };

it("lists elements without geometry and leaves the spatial structure out", async () => {
  const elements = tables(await model("a", false));
  expect(elements.classes(null)).toEqual(
    expect.arrayContaining([
      { ifcClass: "IfcDoor", count: 60 },
      { ifcClass: "IfcFurniture", count: 1 },
      { ifcClass: "IfcRoof", count: 1 },
      { ifcClass: "IfcSpace", count: 1 },
    ]),
  );
  expect(elements.classes(null)).toHaveLength(4);
});

it("gives furniture the storey of its room, as the model tree does", async () => {
  const loaded = await model("a", false);
  const table = await tables(loaded).read(
    { ifcClasses: ["IfcFurniture"], assetIds: null },
    [name, storey],
  );
  expect(table.rows[0]!.values).toEqual(["Banc", "RDC"]);
  const index = createIfcBimIndex(loaded.store, [11]);
  expect(index.getElement(11)?.storeyId).toBe(5);
  expect(index.findIds({ storeyIds: [5] })).toEqual([11]);
});

it("names the building of elements inside and outside storeys", async () => {
  const building: DataTableField = {
    source: "location",
    set: "",
    name: "Building",
  };
  const table = await tables(await model("a", false)).read(
    { ifcClasses: ["IfcRoof", "IfcFurniture", "IfcSpace"], assetIds: null },
    [building, storey],
  );
  expect(table.rows.map(({ values }) => values)).toEqual([
    ["Aile nord", null],
    ["Aile nord", "RDC"],
    ["Aile nord", "RDC"],
  ]);
});

it("orders the storeys of every model by their height in the scene", async () => {
  const elements = tables(
    await model("a", false),
    await model("b", false, {
      upperStorey: "Sous-sol",
      sceneElevation: (elevation) => elevation - 6,
    }),
  );
  expect(elements.storeys()).toEqual(["RDC", "Sous-sol", "R+1"]);
});

it("keeps the unit when a model has no value", async () => {
  const table = await tables(
    await model("a", false),
    await model("b", false, { heightSet: "Autre" }),
  ).read(doors, [height]);
  expect(table.rows).toHaveLength(120);
  expect(table.columns).toEqual([{ numeric: true, unit: "m" }]);
});

it("finds a property carried by the last element only", async () => {
  const fields = tables(await model("a", false)).fields(doors);
  expect(fields).toContainEqual({ field: protection, filled: 1 });
  expect(fields).toContainEqual({ field: external, filled: 60 });
  expect(fields).toContainEqual({ field: width, filled: 60 });
});

it("reads every kind of field, including values inherited from the type", async () => {
  const table = await tables(await model("a", false)).read(doors, [
    storey,
    name,
    external,
    protection,
    width,
  ]);
  expect(table.rows).toHaveLength(60);
  expect(table.rows[0]).toEqual({
    assetId: "a",
    expressId: 100,
    values: ["RDC", "Porte 100", true, null, 0.9],
  });
  expect(table.rows[59]!.values[3]).toBe("Classé");
});

it("shows files in millimetres and in metres in the same unit", async () => {
  const table = await tables(
    await model("metres", false),
    await model("millimetres", true),
  ).read(doors, [height, width]);
  expect(table.columns).toEqual([
    { numeric: true, unit: "m" },
    { numeric: true, unit: "m" },
  ]);
  expect(table.rows).toHaveLength(120);
  for (const { values } of table.rows) {
    expect(values[0]).toBeCloseTo(2, 9);
    expect(values[1]).toBeCloseTo(0.9, 9);
  }
});

it("restricts rows to the chosen models and elements", async () => {
  const elements = tables(await model("a", false), await model("b", false));
  const chosen = await elements.read(
    {
      ifcClasses: ["IfcDoor"],
      assetIds: ["a"],
      elements: [
        { assetId: "a", expressId: 101 },
        { assetId: "b", expressId: 102 },
      ],
    },
    [{ source: "model", set: "", name: "" }],
  );
  expect(chosen.rows).toEqual([
    { assetId: "a", expressId: 101, values: ["a.ifc"] },
  ]);
});

it("reads the models that the server processed", async () => {
  const node = (entity_id: number, parent_id: number, type_name: string) => ({
    entity_id,
    parent_id,
    type_name,
    level: 0,
    path: "",
    children_ids: [],
    element_ids: [],
  });
  const store = createServerDataStore(
    {
      entities: ServerEntityIndex.fromRows([
        { entity_id: 1, type_name: "IFCPROJECT", has_geometry: false },
        {
          entity_id: 2,
          type_name: "IFCBUILDINGSTOREY",
          name: "R+1",
          has_geometry: false,
        },
        {
          entity_id: 3,
          type_name: "IFCDOOR",
          name: "Porte",
          has_geometry: true,
        },
        {
          entity_id: 7,
          type_name: "IFCCURTAINWALL",
          name: "Façade",
          has_geometry: false,
        },
      ]),
      propertySets: new Map([
        [
          6,
          {
            pset_id: 6,
            pset_name: "Pset_DoorCommon",
            properties: [
              {
                property_name: "IsExternal",
                property_value: "true",
                property_type: "boolean",
              },
            ],
          },
        ],
      ]),
      quantitySets: new Map([
        [
          4,
          {
            qset_id: 4,
            qset_name: "BaseQuantities",
            quantities: [
              {
                quantity_name: "Height",
                quantity_value: 2100,
                quantity_type: "length",
              },
            ],
          },
        ],
      ]),
      relationships: [
        { rel_type: "IFCRELAGGREGATES", relating_id: 1, related_id: 2 },
        {
          rel_type: "IFCRELCONTAINEDINSPATIALSTRUCTURE",
          relating_id: 2,
          related_id: 3,
        },
        {
          rel_type: "IFCRELCONTAINEDINSPATIALSTRUCTURE",
          relating_id: 2,
          related_id: 7,
        },
        {
          rel_type: "IFCRELDEFINESBYPROPERTIES",
          relating_id: 4,
          related_id: 3,
        },
        { rel_type: "IFCRELDEFINESBYTYPE", relating_id: 5, related_id: 3 },
        { rel_type: "TYPEHASPROPERTYSETS", relating_id: 6, related_id: 5 },
      ],
      classifications: [],
      materials: [{ element_id: 3, layer_index: 0, material_name: "Chêne" }],
      documents: [],
      spatialHierarchy: {
        nodes: [node(1, 0, "IFCPROJECT"), node(2, 1, "IFCBUILDINGSTOREY")],
        project_id: 1,
        element_to_storey: new Map(),
        element_to_building: new Map(),
        element_to_site: new Map(),
        element_to_space: new Map(),
      },
    },
    "IFC4",
    0,
    3,
    0.001,
  );
  const elements = tables({
    assetId: "server",
    store,
    bimIndex: createIfcBimIndex(store, [3]),
    sceneElevation: (elevation) => elevation,
  });
  const curtainWalls = await elements.read(
    { ifcClasses: ["IfcCurtainWall"], assetIds: null },
    [name, storey],
  );
  expect(curtainWalls.rows.map(({ values }) => values)).toEqual([
    ["Façade", "R+1"],
  ]);
  const table = await elements.read(doors, [
    storey,
    height,
    { source: "material", set: "", name: "" },
    external,
  ]);
  expect(table.columns[1]).toEqual({ numeric: true, unit: "m" });
  expect(table.rows[0]!.values).toEqual(["R+1", 2.1, "Chêne", true]);
});
