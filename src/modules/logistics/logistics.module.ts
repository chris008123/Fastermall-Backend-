import { Module } from '@nestjs/common';
import { LogisticsController } from './logistics.controller';
import { LogisticsService } from './logistics.service';
import { WalletController } from './wallet.controller';
import { WalletService } from './wallet.service';
import { DocumentsController } from './documents.controller';
import { DocumentsService } from './documents.service';
import { StorageService } from '../../shared/storage/storage.service';
import { ProfileService } from './profile.service';
import { PresenceService } from './presence.service';
import { PreferencesController } from './preferences.controller';
import { PreferencesService } from './preferences.service';
import { StaffModule } from '../staff/staff.module';
import { AdminPartnerAccountController, PartnerAccountController } from './partner-account.controller';
import { PartnerAccountService } from './partner-account.service';
import { VirusScanner } from '../../shared/security/virus-scanner';
import { DemandService } from './demand.service';
import {
  AdminRiderRatingsController,
  CustomerRiderRatingController,
  MyRiderRatingController,
} from './rider-ratings.controller';
import { RiderRatingsService } from './rider-ratings.service';

@Module({
  imports: [StaffModule],
  controllers: [LogisticsController, WalletController, PreferencesController, DocumentsController, PartnerAccountController, AdminPartnerAccountController, CustomerRiderRatingController, MyRiderRatingController, AdminRiderRatingsController],
  providers: [LogisticsService, WalletService, PreferencesService, PresenceService, DocumentsService, StorageService, ProfileService, PartnerAccountService, VirusScanner, DemandService, RiderRatingsService],
  exports: [LogisticsService],
})
export class LogisticsModule {}
