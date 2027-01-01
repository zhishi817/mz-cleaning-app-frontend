jest.mock('../config/env', () => ({ API_BASE_URL: 'https://fixture.invalid/api' }))
jest.mock('./appRestartSafety', () => ({ beginAppRestartUnsafeOperation: jest.fn(() => jest.fn()) }))
import { getFieldMaintenanceAccess, recordFieldMaintenanceCompletion } from './fieldMaintenanceCompletion'

const reply = (status: number, body: unknown) => ({status,ok:status < 300,json:async()=>body}) as Response
afterEach(() => { jest.restoreAllMocks() })

test('checks exact property, source and existing record with GET, without sending photos', async () => {
  const get = jest.fn().mockResolvedValue(reply(200,{can_record_completion:true,existing:[{id:'original',area:'厨房',detail:'修把手',price:400}]}))
  globalThis.fetch = get
  await expect(getFieldMaintenanceAccess('fixture-token','prop#1','work_task:source','original')).resolves.toEqual({can_record_completion:true,existing:[{id:'original',area:'厨房',detail:'修把手'}]})
  expect(get).toHaveBeenCalledWith('https://fixture.invalid/api/maintenance/workflow/internal/self-record-access?property_id=prop%231&source_task_id=work_task%3Asource&existing_record_id=original', expect.objectContaining({method:'GET',cache:'no-store'}))
  expect(get.mock.calls[0][1].body).toBeUndefined()
})

test('posts the original and operation identity without allowing an executor override or financial fields', async () => {
  const post = jest.fn().mockResolvedValue(reply(201,{ok:true,id:'original',workflow_status:'pending_review',price:400}))
  globalThis.fetch = post
  const receipt = await recordFieldMaintenanceCompletion('fixture-token',{
    propertyId:'property',sourceTaskId:'source',operationId:'operation',existingRecordId:'original',afterPhotos:['signed-after'],
    ...{assigneeId:'wrong',price:400},
  })
  expect(receipt).toEqual({ok:true,id:'original',workflow_status:'pending_review'})
  expect(JSON.parse(post.mock.calls[0][1].body)).toEqual({property_id:'property',source_task_id:'source',operation_id:'operation',
    existing_record_id:'original',before_photo_urls:[],completion_photo_urls:['signed-after'],completion_note:null})
})

test('permission denial fails closed; no alternate URL is attempted', async () => {
  const get = jest.fn().mockResolvedValue(reply(403,{code:'maintenance_self_report_source_forbidden'}))
  globalThis.fetch = get
  await expect(getFieldMaintenanceAccess('fixture-token','property','source')).rejects.toThrow('没有这张任务的维修登记权限')
  expect(get).toHaveBeenCalledTimes(1)
})
