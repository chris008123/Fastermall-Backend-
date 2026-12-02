import { ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { randomBytes } from 'crypto';
import * as bcrypt from 'bcrypt';
import { DeliveryStatus, PayoutStatus, Prisma, StaffRole } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { StorageService } from '../../shared/storage/storage.service';
import { StaffService } from '../staff/staff.service';
import { WalletService } from './wallet.service';
import { maskNumber } from '../../shared/mask';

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
 * switched off for good. It is refused while they are carrying a delivery,
 * have a cash-out waiting, or are still owed money.
 */
@Injectable()
export class PartnerAccountService {
  private readonly logger = new Logger(PartnerAccountService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly staff: StaffService,
    private readonly wallet: WalletService,
    private readonly storage: StorageService,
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
    const [deliveries, earnings, cashOuts, payouts, documents, tickets, notifications, application] = await Promise.all([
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
      deliveries,
      earnings,
      cashOuts,
      payouts,
      documents,
      supportTickets: tickets,
      notifications,
    };
  }

  /** POST /staff/me/deletion-request: deletes the account straight away. */
  async deleteAccount(userId: string, password: string) {
    const { user, profile } = await this.partner(userId);
    await this.staff.assertCurrentPassword(userId, password);

    const [carrying, pendingCashOuts, owed] = await Promise.all([
      this.prisma.delivery.count({ where: { partnerId: profile.id, status: { in: UNFINISHED } } }),
      this.prisma.payoutRequest.count({ where: { partnerId: profile.id, status: PayoutStatus.PENDING } }),
      this.wallet.balancePesewas(profile.id),
    ]);
    if (carrying > 0) {
      throw new ConflictException({
        message: 'Finish or hand back your current deliveries before deleting your account.',
        code: 'DELIVERIES_IN_PROGRESS',
      });
    }
    if (pendingCashOuts > 0) {
      throw new ConflictException({
        message: 'You have a cash-out waiting to be paid. Delete your account once it has been paid.',
        code: 'CASH_OUT_PENDING',
      });
    }
    if (owed > 0) {
      throw new ConflictException({
        message: `You are still owed GH₵ ${(owed / 100).toFixed(2)}. Cash it out first so you don't lose it.`,
        code: 'BALANCE_REMAINING',
        balancePesewas: owed,
      });
    }

    const documents = await this.prisma.partnerDocument.findMany({
      where: { partnerId: profile.id },
      select: { storagePath: true },
    });
    const now = new Date();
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

    this.logger.log(`Partner account ${user.id} deleted by its owner`);
    return { deleted: true };
  }
}
