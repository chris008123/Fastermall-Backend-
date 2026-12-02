import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { StaffRole } from '@prisma/client';
import { PartnerAccountService } from './partner-account.service';
import { ConfirmPasswordDto } from './dto/confirm-password.dto';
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

  // Body: { password }. Deletes the account straight away (see the service
  // for what is kept and what is wiped).
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('deletion-request')
  deleteAccount(@CurrentUser() user: { userId: string }, @Body() dto: ConfirmPasswordDto) {
    return this.account.deleteAccount(user.userId, dto.password);
  }
}
