import { Module } from '@nestjs/common';
import { LaundryController } from './laundry.controller';
import { LaundryService } from './laundry.service';
import { AddressesModule } from '../addresses/addresses.module';
import { PaymentsModule } from '../payments/payments.module';
import { AdminLaundryVendorsController, LaundryVendorsController } from './laundry-vendors.controller';
import { LaundryVendorsService } from './laundry-vendors.service';

@Module({
  imports: [AddressesModule, PaymentsModule],
  controllers: [LaundryController, LaundryVendorsController, AdminLaundryVendorsController],
  providers: [LaundryService, LaundryVendorsService],
  exports: [LaundryService],
})
export class LaundryModule {}
