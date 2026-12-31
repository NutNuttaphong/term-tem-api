import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Res,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { createReadStream } from 'fs';
import type { Response } from 'express';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { UserRole } from '../../common/constants/domain.constants';
import {
  AuthUser,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';
import { MAX_ATTACHMENT_BYTES } from '../../common/utils/file-validation.util';
import {
  BeneficiariesService,
  type UploadedAttachmentFile,
} from './beneficiaries.service';
import {
  AssignCaseMemberDto,
  CreateBeneficiaryDto,
  QueryBeneficiariesDto,
  TransferCaseDto,
  UpdateBeneficiaryDto,
  UploadAttachmentDto,
} from './beneficiaries.dto';

@ApiTags('Beneficiaries / Cases')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('beneficiaries')
export class BeneficiariesController {
  constructor(private readonly beneficiariesService: BeneficiariesService) {}

  @Get()
  @Roles(UserRole.ADMIN, UserRole.CASE_WORKER, UserRole.VOLUNTEER, UserRole.GUARDIAN)
  findAll(@Query() query: QueryBeneficiariesDto, @CurrentUser() user: AuthUser) {
    return this.beneficiariesService.findAll(query, user);
  }

  @Get(':id')
  @Roles(UserRole.ADMIN, UserRole.CASE_WORKER, UserRole.VOLUNTEER, UserRole.GUARDIAN)
  findOne(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.beneficiariesService.findOne(id, user);
  }

  @Post()
  @Roles(UserRole.ADMIN, UserRole.CASE_WORKER, UserRole.VOLUNTEER)
  create(@Body() dto: CreateBeneficiaryDto, @CurrentUser() user: AuthUser) {
    return this.beneficiariesService.create(dto, user);
  }

  @Patch(':id')
  @Roles(UserRole.ADMIN, UserRole.CASE_WORKER)
  update(
    @Param('id') id: string,
    @Body() dto: UpdateBeneficiaryDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.beneficiariesService.update(id, dto, user);
  }

  @Post(':id/assignments')
  @Roles(UserRole.ADMIN, UserRole.CASE_WORKER)
  assignMember(
    @Param('id') id: string,
    @Body() dto: AssignCaseMemberDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.beneficiariesService.assignMember(id, dto, user);
  }

  @Delete(':id/assignments/:userId')
  @Roles(UserRole.ADMIN, UserRole.CASE_WORKER)
  removeMember(
    @Param('id') id: string,
    @Param('userId') userId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.beneficiariesService.removeMember(id, userId, user);
  }

  @Post(':id/transfer')
  @Roles(UserRole.ADMIN, UserRole.CASE_WORKER)
  transferArea(
    @Param('id') id: string,
    @Body() dto: TransferCaseDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.beneficiariesService.transferArea(id, dto, user);
  }

  @Get(':id/attachments')
  @Roles(UserRole.ADMIN, UserRole.CASE_WORKER, UserRole.VOLUNTEER, UserRole.GUARDIAN)
  listAttachments(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.beneficiariesService.listAttachments(id, user);
  }

  @Post(':id/attachments')
  @Roles(UserRole.ADMIN, UserRole.CASE_WORKER, UserRole.VOLUNTEER)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_ATTACHMENT_BYTES },
    }),
  )
  uploadAttachment(
    @Param('id') id: string,
    @UploadedFile() file: UploadedAttachmentFile | undefined,
    @Body() dto: UploadAttachmentDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.beneficiariesService.uploadAttachment(id, file, dto, user);
  }

  @Get(':id/attachments/:attachmentId/download')
  @Roles(UserRole.ADMIN, UserRole.CASE_WORKER, UserRole.VOLUNTEER, UserRole.GUARDIAN)
  async downloadAttachment(
    @Param('id') id: string,
    @Param('attachmentId') attachmentId: string,
    @CurrentUser() user: AuthUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    const file = await this.beneficiariesService.getAttachmentForDownload(
      id,
      attachmentId,
      user,
    );
    const asciiFallback =
      file.originalName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '') ||
      'document';
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Length', String(file.sizeBytes));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(file.originalName)}`,
    );
    return new StreamableFile(createReadStream(file.filePath));
  }

  @Delete(':id/attachments/:attachmentId')
  @Roles(UserRole.ADMIN, UserRole.CASE_WORKER, UserRole.VOLUNTEER)
  deleteAttachment(
    @Param('id') id: string,
    @Param('attachmentId') attachmentId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.beneficiariesService.deleteAttachment(id, attachmentId, user);
  }
}
