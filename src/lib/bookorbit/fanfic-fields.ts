import type { BookOrbitClient } from "./client";
import { LINK_FIELD_LABEL } from "./metadata";
import type { CustomMetadataFieldSummary, CustomMetadataFieldType } from "./types";

export const MANAGE_LIBRARIES_PERMISSION = "manage_libraries";

export interface DesiredFanficField {
  label: string;
  type: CustomMetadataFieldType;
}

/**
 * Custom fields for fanfic uploads.
 * Warnings / Rating / Relationships / Characters / Categories use list chips.
 * Fandoms → built-in genres; freeform/additional tags → built-in tags (not custom fields).
 */
export const DESIRED_FANFIC_FIELDS: DesiredFanficField[] = [
  { label: LINK_FIELD_LABEL, type: "url" },
  { label: "Warnings", type: "list" },
  { label: "Rating", type: "list" },
  { label: "Relationships", type: "list" },
  { label: "Characters", type: "list" },
  { label: "Categories", type: "list" },
  { label: "Complete", type: "boolean" },
  { label: "Word Count", type: "number" },
];

export interface EnsureFanficFieldsResult {
  fields: CustomMetadataFieldSummary[];
  created: string[];
  enabled: string[];
  warnings: string[];
  canManageLibraries: boolean;
}

function findMatchingField(
  fields: CustomMetadataFieldSummary[],
  desired: DesiredFanficField,
): CustomMetadataFieldSummary | undefined {
  return fields.find(
    (f) =>
      !f.archivedAt &&
      f.label.toLowerCase() === desired.label.toLowerCase() &&
      f.type === desired.type,
  );
}

/**
 * Ensure fanfic custom fields exist and are enabled on `libraryId`.
 * Creating or enabling requires `manage_libraries`. Without it, returns guidance warnings.
 */
export async function ensureFanficCustomFields(
  client: BookOrbitClient,
  libraryId: number,
  permissions: string[] | undefined,
  isSuperuser?: boolean,
): Promise<EnsureFanficFieldsResult> {
  const perms = new Set(permissions ?? []);
  const canManageLibraries =
    Boolean(isSuperuser) || perms.has("*") || perms.has(MANAGE_LIBRARIES_PERMISSION);

  let fields = await client.listActiveCustomMetadataFields();
  const created: string[] = [];
  const enabled: string[] = [];
  const warnings: string[] = [];

  for (const desired of DESIRED_FANFIC_FIELDS) {
    let match = findMatchingField(fields, desired);
    if (!match) {
      if (!canManageLibraries) {
        warnings.push(
          `Missing custom field “${desired.label}” (${desired.type}). ` +
            `Add Manage libraries to the API key (or create the field in BookOrbit) so the extension can auto-create it.`,
        );
        continue;
      }
      try {
        const createdField = await client.createCustomMetadataField({
          label: desired.label,
          type: desired.type,
          enabledLibraryIds: [libraryId],
        });
        created.push(desired.label);
        // Refresh list so subsequent lookups see the new field
        fields = await client.listActiveCustomMetadataFields();
        match = findMatchingField(fields, desired) ?? {
          id: createdField.id,
          label: createdField.label,
          type: createdField.type,
          displayOrder: createdField.displayOrder,
          archivedAt: createdField.archivedAt,
          enabledLibraryIds: createdField.enabledLibraryIds,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        warnings.push(`Could not create “${desired.label}”: ${msg}`);
        continue;
      }
    }

    if (!match.enabledLibraryIds.includes(libraryId)) {
      if (!canManageLibraries) {
        warnings.push(
          `Field “${desired.label}” exists but is not enabled on this library. ` +
            `Enable it in BookOrbit, or grant Manage libraries so the extension can enable it.`,
        );
        continue;
      }
      try {
        const nextIds = [...new Set([...match.enabledLibraryIds, libraryId])];
        await client.updateCustomMetadataField(match.id, { enabledLibraryIds: nextIds });
        enabled.push(desired.label);
        fields = await client.listActiveCustomMetadataFields();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        warnings.push(`Could not enable “${desired.label}” on library ${libraryId}: ${msg}`);
      }
    }
  }

  return {
    fields: await client.listActiveCustomMetadataFields().catch(() => fields),
    created,
    enabled,
    warnings,
    canManageLibraries,
  };
}
