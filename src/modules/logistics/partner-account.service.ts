import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import { JOBS_RUN_EVENT } from '../jobs/jobs.service';
import { createHmac, randomBytes, timingSafeEqual } from 'crypto';
import * as bcrypt from 'bcrypt';
import { DeliveryStatus, PayoutStatus, Prisma, StaffRole } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { StorageService } from '../../shared/storage/storage.service';
import { StaffService } from '../staff/staff.service';
import { WalletService } from './wallet.service';
import { ratingShownToRider } from './rider-ratings.service';
import { maskNumber } from '../../shared/mask';

const DELETION_DELAY_MS = 48 * 60 * 60 * 1000;
const CONFIRM_TOKEN_MS = 5 * 60 * 1000;
const SWEEP_MS = 15 * 60 * 1000;

const UNFINISHED: DeliveryStatus[] = [
  DeliveryStatus.ASSIGNED,
  DeliveryStatus.EN_ROUTE_TO_PICKUP,
  DeliveryStatus.PAY_VENDOR,
  DeliveryStatus.PICKED_UP,
  DeliveryStatus.EN_ROUTE_TO_CUSTOMER,
];

/**
 * A delivery partner's own data: a full export, and deleting the account.
 *
 * Deleting keeps the rows that money and deliveries point to (deliveries,
 * earnings, cash-outs, payouts, tickets) so the books stay right, but wipes
 * everything that identifies the person: name, email, phone, password,
 * payout number, plate, uploaded documents (files too), devices,
 * notifications, preferences and their partner application. The account is
 * switched off for good. See the deletion section below for the 48-hour
 * wait, giving up money still owed, and the admin's immediate deletion.
 */
@Injectable()
export class PartnerAccountService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PartnerAccountService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly staff: StaffService,
    private readonly wallet: WalletService,
    private readonly storage: StorageService,
    @Optional() private readonly config?: ConfigService,
    @Optional() private readonly events?: EventEmitter2,
  ) {}

  private async partner(userId: string) {
    const user = await this.prisma.staffUser.findUnique({
      where: { id: userId },
      include: { deliveryProfile: true },
    });
    if (!user || user.deletedAt) throw new NotFoundException('Account not found');
    if (user.role !== StaffRole.DELIVERY_PARTNER || !user.deliveryProfile) {
      throw new ForbiddenException('Only delivery partners can do this here. Contact an admin.');
    }
    return { user, profile: user.deliveryProfile };
  }

  /** GET /staff/me/data-export: everything stored about the partner, as JSON. */
  async exportData(userId: string) {
    const { user, profile } = await this.partner(userId);
    const [deliveries, earnings, cashOuts, payouts, documents, tickets, notifications, application, customerRating] = await Promise.all([
      this.prisma.delivery.findMany({
        where: { partnerId: profile.id },
        select: {
          id: true,
          status: true,
          distanceKm: true,
          failureReason: true,
          createdAt: true,
          verifiedAt: true,
          order: { select: { id: true, type: true, vendorName: true } },
          statusEvents: { select: { status: true, createdAt: true }, orderBy: { createdAt: 'asc' } },
        },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.driverEarning.findMany({ where: { partnerId: profile.id }, orderBy: { createdAt: 'asc' } }),
      this.prisma.payoutRequest.findMany({ where: { partnerId: profile.id }, orderBy: { createdAt: 'asc' } }),
      this.prisma.partnerPayout.findMany({
        where: { partnerId: profile.id },
        select: { id: true, amount: true, method: true, reference: true, note: true, createdAt: true },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.partnerDocument.findMany({
        where: { partnerId: profile.id },
        select: { id: true, type: true, status: true, expiresAt: true, rejectionReason: true, createdAt: true },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.supportTicket.findMany({
        where: { staffUserId: userId },
        include: { replies: { select: { message: true, createdAt: true, staffUserId: true } } },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.notification.findMany({
        where: { staffUserId: userId },
        select: { title: true, body: true, type: true, isRead: true, createdAt: true },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.partnerApplication.findUnique({
        where: { staffUserId: userId },
        select: {
          fullName: true,
          email: true,
          phone: true,
          dateOfBirth: true,
          address: true,
          partnerType: true,
          plateNumber: true,
          status: true,
          createdAt: true,
        },
      }),
      // Same rule as in the app: an average, never single ratings.
      ratingShownToRider(this.prisma, profile.id),
    ]);

    return {
      exportedAt: new Date().toISOString(),
      account: {
        id: user.id,
        fullName: user.fullName,
        email: user.email,
        phone: user.phone,
        role: user.role,
        createdAt: user.createdAt,
      },
      partnerProfile: {
        type: profile.type,
        vehiclePlate: profile.vehiclePlate,
        payoutNetwork: profile.payoutNetwork,
        // Masked, like everywhere else: the full number never leaves the server.
        payoutNumber: profile.payoutNumber ? maskNumber(profile.payoutNumber) : null,
        preferences: profile.preferences,
        lastSeenAt: profile.lastSeenAt,
        createdAt: profile.createdAt,
      },
      application,
      customerRating,
      deliveries,
      earnings,
      cashOuts,
      payouts,
      documents,
      supportTickets: tickets,
      notifications,
    };
  }

  // ───────── Deletion (decided 3 Dec 2026) ─────────
  //
  // A partner asks; the account is deleted 48 hours later unless they cancel.
  // Money still owed is paid out first (decided 4 Dec 2026): asking creates a
  // cash-out of the whole balance, and the deletion waits until an admin has
  // paid it. Nothing is written off any more. Only an admin can delete at
  // once, through a preview, a short-lived confirmation token, the partner's
  // exact name, a reason and the admin's own password, and only once nothing
  // is owed.

  /** The partner's pending request, or null. */
  async deletionStatus(userId: string) {
    const { user, profile } = await this.partner(userId);
    const [owed, pendingCashOuts] = await Promise.all([
      this.wallet.balancePesewas(profile.id),
      this.prisma.payoutRequest.count({ where: { partnerId: profile.id, status: PayoutStatus.PENDING } }),
    ]);
    return {
      requested: !!user.deletionScheduledFor,
      requestedAt: user.deletionRequestedAt?.toISOString() ?? null,
      scheduledFor: user.deletionScheduledFor?.toISOString() ?? null,
      // Kept for older apps: money owed is paid out now, never given up.
      forfeitsBalance: false,
      balancePesewas: Math.max(0, owed),
      // The deletion waits for these cash-outs to be paid.
      waitingForCashOut: pendingCashOuts > 0,
    };
  }

  /**
   * POST /staff/me/deletion-request { password }. Schedules the deletion 48
   * hours from now. Refused while carrying a delivery. Money still owed is
   * turned into one last cash-out of the whole balance (no minimum, no fee),
   * and the deletion waits until an admin has paid it. `acceptLoseBalance`
   * from older apps is ignored: nobody gives up money any more.
   */
  async requestDeletion(userId: string, password: string, _acceptLoseBalance?: boolean) {
    const { user, profile } = await this.partner(userId);
    await this.staff.assertCurrentPassword(userId, password);
    if (user.deletionScheduledFor) return this.deletionStatus(userId);

    const carrying = await this.prisma.delivery.count({ where: { partnerId: profile.id, status: { in: UNFINISHED } } });
    if (carrying > 0) {
      throw new ConflictException({
        message: 'Finish or hand back the deliveries being carried before deleting the account.',
        code: 'DELIVERIES_IN_PROGRESS',
      });
    }
    const finalCashOut = await this.wallet.finalCashOut(profile.id);
    const owed = finalCashOut?.amountPesewas ?? 0;

    const now = this.now();
    const scheduledFor = new Date(now.getTime() + DELETION_DELAY_MS);
    await this.prisma.staffUser.update({
      where: { id: userId },
      data: { deletionRequestedAt: now, deletionScheduledFor: scheduledFor, deletionForfeitsBalance: false },
    });
    this.events?.emit('partner.deletion.requested', {
      staffUserId: userId,
      fullName: user.fullName,
      scheduledFor: scheduledFor.toISOString(),
      balancePesewas: owed,
    });
    this.logger.log(`Partner ${userId} asked for deletion; due ${scheduledFor.toISOString()}`);
    return { ...(await this.deletionStatus(userId)), finalCashOut };
  }

  /** DELETE /staff/me/deletion-request: changed their mind within the 48 hours. */
  async cancelDeletion(userId: string) {
    await this.partner(userId);
    await this.prisma.staffUser.update({
      where: { id: userId },
      data: { deletionRequestedAt: null, deletionScheduledFor: null, deletionForfeitsBalance: false },
    });
    return this.deletionStatus(userId);
  }

  /** Requests whose 48 hours are up are carried out. Runs every 15 minutes. */
  async runDueDeletions(now = this.now()): Promise<number> {
    const due = await this.prisma.staffUser.findMany({
      where: { deletedAt: null, deletionScheduledFor: { lte: now } },
      select: { id: true },
      take: 50,
    });
    let done = 0;
    for (const { id } of due) {
      try {
        await this.deleteNow(id, 'owner (48-hour request)');
        done++;
      } catch (error) {
        // Carrying a delivery, a cash-out still waiting to be paid, or money
        // still owed (a cash-out that failed): try again later. Admins see
        // these in the pending-deletions list with what is owed.
        this.logger.warn(`Scheduled deletion of ${id} postponed: ${(error as Error).message}`);
      }
    }
    return done;
  }

  // ───────── Admin: delete at once ─────────

  /** Partners waiting out their 48 hours, soonest first. */
  async pendingDeletions() {
    const rows = await this.prisma.staffUser.findMany({
      where: { deletedAt: null, deletionScheduledFor: { not: null } },
      select: {
        id: true,
        fullName: true,
        email: true,
        phone: true,
        deletionRequestedAt: true,
        deletionScheduledFor: true,
        deletionForfeitsBalance: true,
        deliveryProfile: { select: { id: true } },
      },
      orderBy: { deletionScheduledFor: 'asc' },
      take: 100,
    });
    // What each is still owed: the deletion waits until it is paid.
    return Promise.all(
      rows.map(async ({ deliveryProfile, ...row }) => ({
        ...row,
        balanceOwedPesewas: deliveryProfile ? Math.max(0, await this.wallet.balancePesewas(deliveryProfile.id)) : 0,
      })),
    );
  }

  /**
   * Step 1 for an admin: what deleting this partner will do, and a
   * confirmation token valid for 5 minutes that step 2 must send back.
   */
  async adminDeletionPreview(staffId: string, adminId: string) {
    const { user, profile } = await this.partner(staffId);
    const [owed, carrying, pendingCashOuts, documents, deliveries] = await Promise.all([
      this.wallet.balancePesewas(profile.id),
      this.prisma.delivery.count({ where: { partnerId: profile.id, status: { in: UNFINISHED } } }),
      this.prisma.payoutRequest.count({ where: { partnerId: profile.id, status: PayoutStatus.PENDING } }),
      this.prisma.partnerDocument.count({ where: { partnerId: profile.id } }),
      this.prisma.delivery.count({ where: { partnerId: profile.id } }),
    ]);
    const expiresAt = new Date(this.now().getTime() + CONFIRM_TOKEN_MS);
    return {
      partner: { id: user.id, fullName: user.fullName, email: user.email },
      consequences: {
        // Nothing is written off any more: owed money blocks the deletion.
        balanceLostPesewas: 0,
        documentsDeleted: documents,
        deliveriesKeptWithoutName: deliveries,
      },
      balanceOwedPesewas: Math.max(0, owed),
      blockers: [
        ...(carrying ? [`Carrying ${carrying} delivery(ies): reassign or close them first`] : []),
        ...(pendingCashOuts ? ['A cash-out is waiting: mark it paid or failed first'] : []),
        ...(owed > 0 && !pendingCashOuts
          ? [`Still owed GH₵ ${(owed / 100).toFixed(2)}: pay it and record the payout first`]
          : []),
      ],
      confirmation: {
        token: this.confirmToken(staffId, adminId, expiresAt),
        expiresAt: expiresAt.toISOString(),
        typeExactly: user.fullName,
      },
    };
  }

  /**
   * Step 2: deletes at once. Needs the token from the preview (5 minutes),
   * the partner's full name typed exactly, `understood: true`, a reason and
   * the admin's own password. Refused while the partner is still owed money.
   */
  async adminDeleteNow(
    staffId: string,
    adminId: string,
    dto: { token: string; confirmName: string; understood: boolean; reason: string; password: string },
  ) {
    const { user } = await this.partner(staffId);
    if (!this.checkToken(dto.token, staffId, adminId)) {
      throw new BadRequestException({ message: 'The confirmation has expired. Open the deletion summary again.', code: 'CONFIRMATION_EXPIRED' });
    }
    if (dto.confirmName.trim() !== user.fullName.trim()) {
      throw new BadRequestException({ message: `Type the partner's name exactly as shown: ${user.fullName}`, code: 'NAME_MISMATCH' });
    }
    if (dto.understood !== true) {
      throw new BadRequestException({ message: 'Confirm that you understand this cannot be undone.', code: 'NOT_CONFIRMED' });
    }
    if (!dto.reason?.trim() || dto.reason.trim().length < 10) {
      throw new BadRequestException({ message: 'Give a reason of at least 10 characters.', code: 'REASON_REQUIRED' });
    }
    await this.staff.assertCurrentPassword(adminId, dto.password);
    await this.deleteNow(staffId, `admin:${adminId} (${dto.reason.trim()})`);
    return { deleted: true };
  }

  // ───────── Internals ─────────

  /** Refuses what blocks a deletion: deliveries, waiting cash-outs, money owed. */
  private async assertDeletable(partnerId: string): Promise<void> {
    const [carrying, pendingCashOuts, owed] = await Promise.all([
      this.prisma.delivery.count({ where: { partnerId, status: { in: UNFINISHED } } }),
      this.prisma.payoutRequest.count({ where: { partnerId, status: PayoutStatus.PENDING } }),
      this.wallet.balancePesewas(partnerId),
    ]);
    if (carrying > 0) {
      throw new ConflictException({
        message: 'Finish or hand back the deliveries being carried before deleting the account.',
        code: 'DELIVERIES_IN_PROGRESS',
      });
    }
    if (pendingCashOuts > 0) {
      throw new ConflictException({
        message: 'A cash-out is waiting to be paid. Delete the account once it has been paid.',
        code: 'CASH_OUT_PENDING',
      });
    }
    if (owed > 0) {
      throw new ConflictException({
        message: `This partner is still owed GH₵ ${(owed / 100).toFixed(2)}. Pay it before the account is deleted.`,
        code: 'BALANCE_REMAINING',
        balancePesewas: owed,
      });
    }
  }

  /**
   * Wipes the account. Deliveries and money records stay (without the
   * person). Only once nothing is owed, so nothing is ever written off.
   */
  private async deleteNow(userId: string, by: string) {
    const { user, profile } = await this.partner(userId);
    await this.assertDeletable(profile.id);

    const documents = await this.prisma.partnerDocument.findMany({
      where: { partnerId: profile.id },
      select: { storagePath: true },
    });
    const now = this.now();
    // Nobody can sign in with this: a random password nobody knows.
    const unusable = await bcrypt.hash(randomBytes(32).toString('hex'), 10);

    await this.prisma.$transaction([
      this.prisma.staffUser.update({
        where: { id: userId },
        data: {
          fullName: 'Deleted partner',
          email: null,
          phone: null,
          passwordHash: unusable,
          isActive: false,
          deactivatedAt: now,
          deletedAt: now,
          deletionScheduledFor: null,
          resetCodeHash: null,
          resetExpiresAt: null,
          resetAttempts: 0,
          failedLoginAttempts: 0,
          lockedUntil: null,
        },
      }),
      this.prisma.deliveryPartnerProfile.update({
        where: { id: profile.id },
        data: {
          isAvailable: false,
          currentLat: null,
          currentLng: null,
          locationAt: null,
          locationAccuracyM: null,
          vehiclePlate: null,
          payoutNetwork: null,
          payoutNumber: null,
          preferences: Prisma.DbNull,
        },
      }),
      this.prisma.staffSession.updateMany({ where: { staffUserId: userId, revokedAt: null }, data: { revokedAt: now } }),
      this.prisma.device.deleteMany({ where: { staffUserId: userId } }),
      this.prisma.notification.deleteMany({ where: { staffUserId: userId } }),
      this.prisma.partnerDocument.deleteMany({ where: { partnerId: profile.id } }),
      this.prisma.partnerApplication.updateMany({
        where: { staffUserId: userId },
        data: {
          fullName: 'Deleted partner',
          email: `deleted-${userId}@deleted.invalid`,
          phone: `deleted-${userId}`,
          address: '',
          plateNumber: null,
          dateOfBirth: new Date('1900-01-01T00:00:00Z'),
        },
      }),
    ]);

    // Files last: the rows are gone either way, and a storage hiccup only
    // leaves an orphan file, which is logged.
    for (const doc of documents) {
      await this.storage.remove(doc.storagePath).catch((e) =>
        this.logger.error(`Could not remove a deleted partner's document: ${(e as Error).message}`),
      );
    }
    this.logger.log(`Partner account ${user.id} deleted by ${by}`);
  }

  private confirmToken(staffId: string, adminId: string, expiresAt: Date) {
    const exp = expiresAt.getTime();
    const sig = createHmac('sha256', this.secret).update(`delete:${staffId}:${adminId}:${exp}`).digest('hex');
    return `${exp}.${sig}`;
  }

  private checkToken(token: string, staffId: string, adminId: string): boolean {
    const [expRaw, sig] = String(token ?? '').split('.');
    const exp = Number(expRaw);
    if (!Number.isFinite(exp) || !sig || exp < this.now().getTime()) return false;
    const want = createHmac('sha256', this.secret).update(`delete:${staffId}:${adminId}:${exp}`).digest('hex');
    return want.length === sig.length && timingSafeEqual(Buffer.from(want), Buffer.from(sig));
  }

  private get secret() {
    return this.config?.get<string>('jwt.secret') ?? 'partner-deletion';
  }

  /** The current time. A method so tests can pin it. */
  protected now() {
    return new Date();
  }

  onModuleInit() {
    this.timer = setInterval(() => {
      this.runDueDeletions().catch((e) => this.logger.error(`Deletion sweep failed: ${(e as Error).message}`));
    }, SWEEP_MS);
    this.timer.unref();
  }

  /** Also run at startup and by an outside scheduler (see JobsService). */
  @OnEvent(JOBS_RUN_EVENT)
  runScheduledJobs() {
    return this.runDueDeletions();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }
}
