import {
  Column,
  Entity,
  Index,
  PrimaryColumn,
  PrimaryGeneratedColumn,
} from "typeorm";

@Entity("charter_revision")
export class CharterRevisionEntity {
  @PrimaryColumn() revId!: string;
  @Column() title!: string;
  @Column("text") rawInput!: string;
  @Column("text") canonicalJson!: string;
  @Column({ default: false }) isCurrent!: boolean;
  @Column() createdAt!: string;
}

@Entity("charter_rejected_edit")
export class CharterRejectedEditEntity {
  @PrimaryGeneratedColumn() id!: number;
  @Column("text") rawInput!: string;
  @Column("text", { nullable: true }) normalisedForm!: string | null;
  @Column("text") diagnosticsJson!: string;
  @Column() lastValidRevId!: string;
  @Column() createdAt!: string;
}

@Entity("session_record")
export class SessionEntity {
  @PrimaryColumn() sessionId!: string;
  @Column() actor!: string;
  @Column() refreshTokenHash!: string;
  @Column({ default: 1 }) generation!: number;
  @Column({ default: false }) revoked!: boolean;
  @Column() expiresAt!: string;
  @Column() createdAt!: string;
}

@Entity("command_receipt")
@Index(["hearing", "clientKey"], { unique: true })
export class CommandReceiptEntity {
  @PrimaryColumn() uid!: string;
  @Column() hearing!: string;
  @Column() clientKey!: string;
  @Column() actor!: string;
  @Column("text") canonicalPayload!: string;
  @Column() decisionVersion!: number;
  @Column("text") responseJson!: string;
  @Column({ nullable: true }) traceId?: string;
  @Column() createdAt!: string;
}

@Entity("quarantine_message")
export class QuarantineMessageEntity {
  @PrimaryGeneratedColumn() id!: number;
  @Column() streamEntryId!: string;
  @Column({ nullable: true }) uid!: string;
  @Column("text") rawPayload!: string;
  @Column() attempts!: number;
  @Column("text") reason!: string;
  @Column({ default: false }) redriven!: boolean;
  @Column() createdAt!: string;
}

@Entity("permit_job")
export class PermitJobEntity {
  @PrimaryColumn() jobId!: string;
  @Column() charterRevision!: string;
  @Column("text") charterSnapshotJson!: string;
  @Column("text") optionsJson!: string;
  @Column() totalSubsets!: number;
  @Column({ default: 0 }) cursorMask!: number;
  @Column() status!: string; // queued | running | paused | completed | cancelled | failed
  @Column("varchar", { nullable: true }) leaseHolder!: string | null;
  @Column("varchar", { nullable: true }) leaseExpiresAt!: string | null;
  @Column({ default: 0 }) fencingToken!: number;
  @Column("text", { nullable: true }) partialBestJson!: string | null;
  @Column("text", { nullable: true }) finalResultJson!: string | null;
  @Column("text", { nullable: true }) failureReason!: string | null;
  @Column("varchar", { nullable: true }) traceId!: string | null;
  @Column() createdAt!: string;
  @Column() updatedAt!: string;
}

@Entity("fencing_audit")
export class FencingAuditEntity {
  @PrimaryGeneratedColumn() id!: number;
  @Column() targetType!: string; // bulletin | permit_job
  @Column() targetId!: string;
  @Column() workerId!: string;
  @Column() durableIdentity!: string; // hearing:version or jobId:fencingToken
  @Column({ nullable: true }) streamEntryId!: string;
  @Column({ default: 0 }) leaseGeneration!: number;
  @Column() outcome!: string; // accepted_write | refused_write | acknowledged
  @Column("text") reason!: string;
  @Column() createdAt!: string;
}

@Entity("appeal_prediction")
export class AppealPredictionEntity {
  @PrimaryColumn() id!: string;
  @Column("text") oldCharterJson!: string;
  @Column("text") newCharterJson!: string;
  @Column() targetConclusion!: string;
  @Column("text") predictedEffect!: string;
  @Column("text") reason!: string;
  @Column("text", { nullable: true }) evaluationJson!: string | null;
  @Column("text", { nullable: true }) correctionNote!: string | null;
  @Column() createdAt!: string;
}
