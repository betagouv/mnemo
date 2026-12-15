import type { IfcDataStore } from "@ifc-lite/parser";
import type { FederationRegistry } from "@ifc-lite/renderer";
import type { UserSettings } from "@mnemo/contracts/user-settings";

type ClassedModel = {
  store: IfcDataStore;
  meshIds: ReadonlySet<number>;
};

type HiddenClassSettings = Pick<UserSettings, "hideOpenings" | "hideSpaces">;

/** Lower case: the class of an element is compared whatever its spelling in the file. */
const openingClasses = ["ifcopeningelement", "ifcopeningstandardcase"];
const spaceClasses = ["ifcspace"];

/** The elements of the IFC classes an account chose not to see, in every loaded model. */
export class HiddenIfcClasses {
  /** Global ids, as the renderer hides them. */
  readonly hiddenIds = new Set<number>();
  private classes = new Set<string>();

  constructor(
    private readonly models: ReadonlyMap<string, ClassedModel>,
    private readonly federation: FederationRegistry,
  ) {}

  /** Whether the hidden classes changed. */
  apply({ hideOpenings, hideSpaces }: HiddenClassSettings) {
    const classes = new Set([
      ...(hideOpenings ? openingClasses : []),
      ...(hideSpaces ? spaceClasses : []),
    ]);
    const unchanged =
      classes.size === this.classes.size &&
      [...classes].every((ifcClass) => this.classes.has(ifcClass));
    if (unchanged) return false;
    this.classes = classes;
    this.rebuild();
    return true;
  }

  hides(ifcClass: string) {
    return this.classes.has(ifcClass.toLowerCase());
  }

  /** Reads the loaded models again, after one arrives or leaves. */
  rebuild() {
    this.hiddenIds.clear();
    if (!this.classes.size) return;
    for (const model of this.models.values()) {
      for (const id of model.meshIds) {
        const local = this.federation.fromGlobalId(id);
        if (!local) continue;
        const ifcClass = model.store.entities.getTypeName(local.expressId);
        if (ifcClass && this.hides(ifcClass)) this.hiddenIds.add(id);
      }
    }
  }
}
