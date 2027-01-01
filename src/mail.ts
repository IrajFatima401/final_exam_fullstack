import { Entity, PrimaryColumn, Column, Index } from "typeorm";
import {
  IsIn,
  IsString,
  Min,
  IsInt,
  Length,
  Matches,
  IsArray,
  ArrayMaxSize,
  IsOptional,
} from "class-validator";
import { Transform } from "class-transformer";

export class Note {
  @Matches(/^[a-zA-Z0-9_-]{1,64}$/) tag!: string;
  @IsOptional() @Matches(/^[a-zA-Z0-9_-]{1,64}$/) opId?: string;
  @IsInt() @Min(0) version!: number;
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsString()
  @Length(1, 90)
  text!: string;
  @IsIn(["add", "remove"]) op!: string;
  @IsArray() @ArrayMaxSize(256) @IsString({ each: true }) seen!: string[];
}

@Entity()
export class MarginNote {
  @PrimaryColumn() uid!: string;
  @Column() hearing!: string;
  @Column() actor!: string;
  @Column("simple-json") payload!: Note;
}

@Entity()
export class Dispatch {
  @PrimaryColumn() uid!: string;
  @Column() hearing!: string;
  @Column() version!: number;
  @Column({ default: false }) sent!: boolean;
  @Column("varchar", { nullable: true }) traceId?: string | null;
  @Column("varchar", { nullable: true }) streamEntryId?: string | null;
}

@Entity()
@Index(["hearing", "version"], { unique: true })
export class Bulletin {
  @PrimaryColumn() uid!: string;
  @Column() hearing!: string;
  @Column() version!: number;
  @Column("simple-json") summary!: object;
}

export type MergedLabelEntry = {
  hearing: string;
  version: number;
  text: string;
  tag: string; // representative active tag for UI key compatibility
  activeTags: string[];
  contributors: string[];
  hiddenContributions: {
    tag: string;
    addedBy: string;
    removedBy: string[];
  }[];
};

/**
 * Exact Observed-Remove Set (OR-Set) merge over (AddRecords, RemovedTags).
 * - Label identity: (hearing, version, trimmedText) preserving case.
 * - Merge: set union of add records and set union of scoped removed tags.
 * - Out-of-order safety: a remove arriving before its corresponding add still suppresses that add tag!
 * - Commutative, associative, and idempotent; zero reliance on wall-clock timestamps.
 */
export function mergeOrSet(
  records: { hearing?: string; actor?: string; payload: Note }[],
  defaultHearing = "local",
): {
  visible: MergedLabelEntry[];
  addRecords: {
    hearing: string;
    version: number;
    text: string;
    tag: string;
    actor: string;
  }[];
  removedTagsByLabel: Record<string, string[]>;
  hiddenLabels: MergedLabelEntry[];
} {
  const addMap = new Map<
    string,
    {
      hearing: string;
      version: number;
      text: string;
      tag: string;
      actor: string;
    }
  >();
  const removeMap = new Map<string, Map<string, Set<string>>>();

  const labelKeyOf = (hearing: string, version: number, text: string) =>
    `${hearing}::${version}::${text}`;

  for (const rec of records) {
    const note = rec.payload;
    if (!note || typeof note.text !== "string") continue;
    const trimmed = note.text.trim();
    if (!trimmed || trimmed.length > 90) continue;
    const hearing = rec.hearing ?? defaultHearing;
    const version = Number.isInteger(note.version) ? note.version : 0;
    const actor = rec.actor ?? "inspector";
    const lKey = labelKeyOf(hearing, version, trimmed);

    if (note.op === "add") {
      const addKey = `${lKey}::${note.tag}`;
      if (!addMap.has(addKey)) {
        addMap.set(addKey, {
          hearing,
          version,
          text: trimmed,
          tag: note.tag,
          actor,
        });
      }
    } else if (note.op === "remove") {
      if (!removeMap.has(lKey)) removeMap.set(lKey, new Map());
      const tagRemovers = removeMap.get(lKey)!;
      for (const targetTag of note.seen ?? []) {
        if (!tagRemovers.has(targetTag)) tagRemovers.set(targetTag, new Set());
        tagRemovers.get(targetTag)!.add(actor);
      }
    }
  }

  // Group all adds by label identity (sorted deterministically for canonical state comparison)
  const groupedAdds = new Map<
    string,
    {
      hearing: string;
      version: number;
      text: string;
      adds: { tag: string; actor: string }[];
    }
  >();

  const sortedAddRecords = [...addMap.values()].sort(
    (a, b) =>
      a.hearing.localeCompare(b.hearing) ||
      a.version - b.version ||
      a.text.localeCompare(b.text) ||
      a.tag.localeCompare(b.tag),
  );

  for (const a of sortedAddRecords) {
    const lKey = labelKeyOf(a.hearing, a.version, a.text);
    if (!groupedAdds.has(lKey)) {
      groupedAdds.set(lKey, {
        hearing: a.hearing,
        version: a.version,
        text: a.text,
        adds: [],
      });
    }
    groupedAdds.get(lKey)!.adds.push({ tag: a.tag, actor: a.actor });
  }

  const visibleEntries: MergedLabelEntry[] = [];
  const hiddenLabels: MergedLabelEntry[] = [];

  for (const [lKey, group] of groupedAdds.entries()) {
    const removedForLabel =
      removeMap.get(lKey) ?? new Map<string, Set<string>>();
    const activeAdds = group.adds.filter((a) => !removedForLabel.has(a.tag));
    const hiddenContributions = group.adds
      .filter((a) => removedForLabel.has(a.tag))
      .map((a) => ({
        tag: a.tag,
        addedBy: a.actor,
        removedBy: [...removedForLabel.get(a.tag)!].sort(),
      }));

    if (activeAdds.length > 0) {
      const contributors = Array.from(
        new Set(activeAdds.map((a) => a.actor)),
      ).sort();
      const activeTags = activeAdds.map((a) => a.tag).sort();
      visibleEntries.push({
        hearing: group.hearing,
        version: group.version,
        text: group.text,
        tag: activeTags[0],
        activeTags,
        contributors,
        hiddenContributions,
      });
    } else if (hiddenContributions.length > 0) {
      hiddenLabels.push({
        hearing: group.hearing,
        version: group.version,
        text: group.text,
        tag: hiddenContributions[0].tag,
        activeTags: [],
        contributors: [],
        hiddenContributions,
      });
    }
  }

  const removedTagsByLabel: Record<string, string[]> = {};
  for (const lKey of [...removeMap.keys()].sort()) {
    removedTagsByLabel[lKey] = [...removeMap.get(lKey)!.keys()].sort();
  }

  return {
    visible: visibleEntries,
    addRecords: sortedAddRecords,
    removedTagsByLabel,
    hiddenLabels,
  };
}

/**
 * Backward-compatible helper accepting raw Note[] (used by tests/office.test.cjs)
 * while applying full OR-Set visibility semantics.
 */
export function visible(notes: Note[]): MergedLabelEntry[] {
  return mergeOrSet(
    notes.map((n) => ({
      hearing: "local",
      actor: "inspector",
      payload: {
        tag: n.tag,
        version: n.version ?? 0,
        text: n.text,
        op: n.op,
        seen: Array.isArray(n.seen) ? n.seen : [],
      },
    })),
  ).visible;
}
