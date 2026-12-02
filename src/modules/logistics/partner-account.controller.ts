import { Body, Controller, Delete, Get, Param, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { StaffRole } from '@prisma/client';
import { PartnerAccountService } from './partner-account.service';
import { AdminDeletePartnerDto, RequestDeletionDto } from './dto/partner-deletion.dto';
import { JwtAuthGuard } from '../../shared/guards/jwt-auth.guard';
import { RolesGuard } from '../../shared/guards/roles.guard';
import { Roles } from '../../shared/decorators/roles.decorator';
import { CurrentUser } from '../../shared/decorators/current-user.decorator';

// A delivery partner's own data (the routes the partner app already uses).
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(StaffRole.DELIVERY_PARTNER)
@Controller('staff/me')
export class PartnerAccountController {
  constructor(private readonly account: PartnerAccountService) {}

  // Everything stored about the partner, as one JSON document.
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Get('data-export')
  exportData(@CurrentUser() user: { userId: string }) {
    return this.account.exportData(user.userId);
  }

  // Whether a deletion is pending, when it happens, and what is still owed.
  @Get('deletion-request')
  deletionStatus(@CurrentUser() user: { userId: string }) {
    return this.account.deletionStatus(user.userId);
  }

  // Body: { password, acceptLoseBalance? }. The account is deleted 48 hours
  // later unless the partner cancels.
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('deletion-request')
  requestDeletion(@CurrentUser() user: { userId: string }, @Body() dto: RequestDeletionDto) {
    return this.account.requestDeletion(user.userId, dto.password, dto.acceptLoseBalance === true);
  }

  @Delete('deletion-request')
  cancelDeletion(@CurrentUser() user: { userId: string }) {
    return this.account.cancelDeletion(user.userId);
  }
}

// Admins: pending requests, and deleting a partner at once (two steps).
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(StaffRole.ADMIN)
@Controller('admin/partners')
export class AdminPartnerAccountController {
  constructor(private readonly account: PartnerAccountService) {}

  @Get('deletion-requests')
  pending() {
    return this.account.pendingDeletions();
  }

  // Step 1: what will be lost, and a confirmation token (5 minutes).
  @Get(':staffId/deletion-preview')
  preview(@Param('staffId') staffId: string, @CurrentUser() user: { userId: string }) {
    return this.account.adminDeletionPreview(staffId, user.userId);
  }

  // Step 2: { token, confirmName, understood, reason, password }.
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post(':staffId/delete')
  remove(@Param('staffId') staffId: string, @CurrentUser() user: { userId: string }, @Body() dto: AdminDeletePartnerDto) {
    return this.account.adminDeleteNow(staffId, user.userId, dto);
  }
}
