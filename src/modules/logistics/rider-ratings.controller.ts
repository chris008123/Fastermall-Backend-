import { Body, Controller, Delete, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { StaffRole } from '@prisma/client';
import { CurrentUser } from '../../shared/decorators/current-user.decorator';
import { Roles } from '../../shared/decorators/roles.decorator';
import { CustomerGuard } from '../../shared/guards/customer.guard';
import { JwtAuthGuard } from '../../shared/guards/jwt-auth.guard';
import { RolesGuard } from '../../shared/guards/roles.guard';
import { ListRiderRatingsQueryDto, RateRiderDto } from './dto/rider-rating.dto';
import { RiderRatingsService } from './rider-ratings.service';

// The customer rates the rider of their own delivered food order.
@UseGuards(JwtAuthGuard, CustomerGuard)
@Controller('orders/:id/rider-rating')
export class CustomerRiderRatingController {
  constructor(private readonly ratings: RiderRatingsService) {}

  @Get()
  state(@Param('id') orderId: string, @CurrentUser() user: { userId: string }) {
    return this.ratings.state(orderId, user.userId);
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post()
  rate(@Param('id') orderId: string, @CurrentUser() user: { userId: string }, @Body() dto: RateRiderDto) {
    return this.ratings.rate(orderId, user.userId, dto);
  }
}

// A rider's own average (null until there are enough ratings).
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(StaffRole.DELIVERY_PARTNER)
@Controller('logistics/me/rating')
export class MyRiderRatingController {
  constructor(private readonly ratings: RiderRatingsService) {}

  @Get()
  mine(@CurrentUser() user: { userId: string }) {
    return this.ratings.myRating(user.userId);
  }
}

@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(StaffRole.ADMIN)
@Controller('admin')
export class AdminRiderRatingsController {
  constructor(private readonly ratings: RiderRatingsService) {}

  // :staffId is the partner's staff account id (as in GET /admin/partners).
  @Get('partners/:staffId/ratings')
  list(@Param('staffId') staffId: string, @Query() query: ListRiderRatingsQueryDto) {
    return this.ratings.listForPartner(staffId, query);
  }

  @Delete('rider-ratings/:id')
  remove(@Param('id') id: string) {
    return this.ratings.remove(id);
  }
}
