import { PROJECT_ASSET_MIME_EXTENSIONS } from '../public/core/project-asset-types.js';
import { SMART_WPS_RELATION_SOURCE_ID_PATTERN, SMART_WPS_RELATION_SOURCE_SCHEMA, WPS_CLOUD_ORIGINAL_LINK_PATTERN } from '../public/core/smart-document-wps-source.js';
import { WPS_CLOUD_SELECTION_LIMIT } from './wps-cloud-files.js';
import { SMART_AIR_SCRIPT_ACTION_SCHEMA, SMART_AIR_SCRIPT_ARGUMENT_LIMIT, SMART_AIR_SCRIPT_ARGUMENT_NAME, SMART_AIR_SCRIPT_SEQUENCE_SCHEMA,
  SMART_BUTTON_MAX_STEPS, SMART_WPS_MESSAGE_ACTION_SCHEMA } from '../public/core/smart-document-button.js';
import { SMART_BUTTON_MESSAGE_GROUP_LIMIT, SMART_BUTTON_MESSAGE_RECIPIENT_LIMIT, SMART_BUTTON_MESSAGE_REQUEST_PATTERN, SMART_BUTTON_MESSAGE_SOURCE_PATTERN } from './smart-button-messages.js';
import { WPS_CARD_CALLBACK_PATH, WPS_CARD_CHALLENGE_MAX_LENGTH } from './wps-card-callback.js';

/** Route contracts for the existing LAN transport and versioned project automation endpoints. */
export function buildOpenAPI(schema, version) {
  const schemas = JSON.parse(JSON.stringify(schema.$defs).replaceAll('#/$defs/', '#/components/schemas/'));
  const ref = name => ({ $ref: `#/components/schemas/${name}` });
  const text = { type: 'string' }, binary = { type: 'string', format: 'binary' };
  const id = { ...text, pattern: '^[A-Za-z_][A-Za-z0-9_-]{0,63}$', maxLength: 64 };
  const integer = { type: 'integer', minimum: 0 };
  const object = (properties, required = Object.keys(properties)) => ({ type: 'object', properties, required });
  const envelope = properties => object({ projectId: id, revision: integer, ...properties });
  const paths = {};
  const errors = Object.fromEntries([
    [400, 'Invalid request or content'], [401, 'Missing, expired, or invalid session'], [403, 'Read-only or foreign project session'],
    [404, 'Entity or route not found'], [405, 'Method not allowed'], [409, 'Revision, content, or idempotency conflict'],
    [410, 'Expired ZIP import ticket'], [413, 'Request or project too large'], [415, 'Unsupported media or request content type'],
    [429, 'Rate or queue limit'], [502, 'Browser or reader resource failure'], [503, 'Storage, service, or browser unavailable'], [504, 'Render timeout'],
  ].map(([status, description]) => [status, { description, content: { 'application/json': { schema: ref('Error') } } }]));
  function add(pathname, method, summary, {
    security = [{ projectSession: [] }], status = 200, requestSchema, requestContent,
    responseSchema = { type: 'object' }, responseType = 'application/json', parameters = [], headers,
  } = {}) {
    const names = [...pathname.matchAll(/\{([^}]+)\}/g)].map(match => match[1]);
    const result = { summary, operationId: `${method}_${pathname.replace(/[^A-Za-z0-9]+/g, '_')}`, security,
      parameters: [...names.map(name => ({ name, in: 'path', required: true, schema: name === 'importId' ? { type: 'string', pattern: '^i_[a-f0-9]{32}$', minLength: 34, maxLength: 34 } : id })), ...parameters],
      responses: { [status]: { description: 'Success', ...(method === 'head' ? {} : { content: { [responseType]: { schema: responseSchema } } }), ...(headers ? { headers } : {}) }, ...errors },
    };
    if (requestSchema || requestContent) result.requestBody = { required: true, content: requestContent ?? { 'application/json': { schema: ref(requestSchema) } } };
    paths[pathname] ??= {}; paths[pathname][method] = result;
    return result;
  }
  const query = (name, schema, description, required = false) => ({ name, in: 'query', required, schema, ...(description ? { description } : {}) });
  add('/api/auth/wps/status','get','Read safe WPS availability and verified browser identity',{security:[{}, {wpsIdentitySession:[]}],responseSchema:ref('WpsAuthStatus')});
  const avatar=add('/api/auth/wps/avatar/{handle}','get','Load a temporary WPS profile image without exposing provider credentials',{
    security:[{wpsIdentitySession:[]}], responseType:'image/*',responseSchema:{type:'string',format:'binary'},
    headers:{'Cache-Control':{schema:{const:'private, no-store'}}},
  });
  avatar.parameters[0].schema={type:'string',pattern:'^[A-Za-z0-9_-]{32}$'};
  avatar.responses[404]={description:'Unavailable image or expired login'};
  const secureLogin=add('/api/auth/wps/workspace','get','Start login on the configured HTTPS workspace without forwarding credentials',{security:[],status:303,headers:{Location:{schema:text}}});
  delete secureLogin.responses[303].content;
  const login=add('/api/auth/wps/start','get','Begin WPS OAuth using browser-bound one-time state',{security:[],status:302,parameters:[query('workspace',{const:'1'},'Open workspace after successful login'),query('returnTo',{const:'/wps-auth-complete.html'},'Controlled same-origin completion page')],headers:{Location:{schema:text}}});delete login.responses[302].content;
  const cloudStartOptions = {
    security: [{ wpsIdentitySession: [] }], status: 302,
    parameters: [query('returnTo', { const: '/wps-auth-complete.html' }, 'Controlled same-origin completion page')],
    headers: { Location: { schema: text }, 'Cache-Control': { schema: { const: 'no-store' } } },
  };
  const cloudStart = add('/api/auth/wps/cloud-files/start', 'get', 'Begin delegated WPS cloud file authorization', cloudStartOptions);
  delete cloudStart.responses[302].content;
  cloudStart.description = 'Binds the temporary grant to the current WPS browser identity. The consent request includes kso.user_base.read, kso.file.read, kso.file.search, and kso.doclib.read.';
  const relationStart = add('/api/auth/wps/cloud-relations/start', 'get', 'Begin delegated WPS multidimensional table authorization', cloudStartOptions);
  delete relationStart.responses[302].content;
  relationStart.description = 'Uses a grant bound to the current WPS browser identity, separate from attachment access. The user consent request includes kso.user_base.read, kso.file.read, kso.file.search, kso.doclib.read, and kso.dbsheet.read.';
  const wikiStart = add('/api/auth/wps/cloud-wiki/start', 'get', 'Begin delegated WPS knowledge base authorization', cloudStartOptions);
  delete wikiStart.responses[302].content;
  wikiStart.description = 'Available when Wiki browsing is enabled. The separate consent request includes kso.user_base.read and kso.wiki.readwrite. The grant is used for read-only Wiki browsing.';
  const callback=add('/api/auth/wps/callback','get','Verify one-time browser state and exchange WPS authorization code',{security:[],status:303,parameters:[query('state',text,'One-time browser state for WPS login or additional WPS grants'),query('code',text,'Provider authorization code'),query('error',text,'Provider denial code')],headers:{Location:{schema:text}}});delete callback.responses[303].content;
  add('/api/auth/wps/logout','post','Clear WPS identity and revoke project capabilities issued through it',{security:[{}, {wpsIdentitySession:[]}],responseSchema:object({ok:{const:true}})});
  const cardSignature = { name:'X-Kso-Authorization', in:'header', required:true, schema:text,
    description:'WPS KSO-1 signature calculated with the separate callback encryption key.' };
  const cardDate = { name:'X-Kso-Date', in:'header', required:true, schema:text, description:'Signed HTTP date in RFC 1123 format.' };
  const challenge = { ...text, maxLength:WPS_CARD_CHALLENGE_MAX_LENGTH };
  const cardInteraction = add(WPS_CARD_CALLBACK_PATH, 'post', 'Receive signed WPS collaboration card actions', {
    security:[], parameters:[cardSignature, cardDate],
    requestContent:{ 'application/json':{ schema:{ oneOf:[
      object({ challenge }),
      object({ callback_name:{ const:'xz_card' }, app_id:text,
        data:object({ company_id:text, user_id:text, app_ctx_id:text, content:object({ action:text }) }, ['company_id','user_id','content']) }),
    ] } } },
    responseSchema:{ oneOf:[object({ challenge }), object({
      code:{ const:0 }, msg:text, data:object({ type:{ const:'card' }, content:object({ card:{ type:'object' } }) }),
    })] },
    headers:{ 'Cache-Control':{ schema:{ const:'no-store' } } },
  });
  cardInteraction.description = 'Enabled with a separate callback key. Authenticates the exact signed request body, requires the intended WPS recipient to retain project edit access, and durably records a successful action with the resulting project update.';
  const callbackError = { 'application/json':{ schema:object({ code:{ type:'integer' }, msg:text }) } };
  for (const status of [400, 401, 403, 413, 415, 429, 503]) {
    cardInteraction.responses[status] = { ...cardInteraction.responses[status], content:callbackError };
  }
  cardInteraction.responses[500] = { description:'Callback could not be processed', content:callbackError };
  for (const name of ['catalog', 'schema.json', 'openapi.json', 'render/status', 'health']) add(`/api/v1/${name}`, 'get', name, { security: [] });
  add('/api/v1/mcp/endpoint','get','Discover the HTTPS port on the same LAN IP from the subnet-only HTTP listener.',{
    security:[],responseSchema:object({httpsPort:{type:'integer',minimum:1,maximum:65535}})
  });
  add('/api/v1/mcp/ca.crt','get','Download the built-in public CA over HTTPS. Verify the SHA-256 pin on subsequent connections.',{
    security:[],responseType:'application/x-pem-file',responseSchema:text,headers:{'Cache-Control':{schema:{const:'no-store'}}}
  });
  add('/api/v1/workspace','get','List projects in this server data directory and its opaque storage scope',{security:[],responseSchema:object({
    workspaceId:text,demoOnServer:{type:'boolean'},wpsSignIn:{type:'boolean'},secureOrigin:{type:'string',format:'uri'},projects:{type:'array',items:object({id,name:text,updatedAt:{type:'string',format:'date-time'},access:ref('ProjectAccess')})},
    publicUrl:{type:'string',format:'uri',description:'Configured HTTPS origin for shared invitations.'},
  },['workspaceId','projects'])});
  const base = '/api/v1/projects/{projectId}';
  add('/api/v1/projects', 'post', 'Create project and editor session', { security: [], status: 201, requestSchema: 'CreateProjectRequest', responseSchema: ref('SessionResponse') });
  add(`${base}/join`, 'post', 'Join project using its access policy and requested role', { security: [], requestSchema: 'JoinProjectRequest', responseSchema: ref('SessionResponse') });
  add(`${base}/nickname`, 'put', 'Change only the current session nickname for presence and future edits', {
    requestContent: {'application/json':{schema:object({nickname:{type:'string',minLength:1,maxLength:48}})}},
    responseSchema:object({clientId:id,nickname:text}),
  }).description = 'Readers and editors retain their role, session and revision. WPS identities are managed by the provider.';
  add(`${base}/access`, 'get', 'Read safe project access policy without credentials', { security: [], responseSchema: object({ projectId: id, access: ref('ProjectAccess') }) });
  add(`${base}/access`, 'put', 'Change non-WPS project access or bind a verified WPS owner and replace previous project sessions', { requestSchema: 'UpdateProjectAccessRequest', responseSchema: ref('SessionResponse') });
  const personInfo = add('/api/projects/{projectId}/smart-person-info', 'post', 'Read configured enterprise directory columns as a verified WPS project member', {
    requestSchema: 'WpsPersonInfoRequest', responseSchema: ref('WpsPersonInfoResponse'),
    headers: { 'Cache-Control': { schema: { const: 'no-store' } } },
  });
  personInfo.description = 'Requires an active WPS reader or editor project session. The server validates the saved person and requested parts before and after reading the configured enterprise directory. Saved contacts outside the current project, WPS application or enterprise are omitted. The response is transient.';
  const buttonMessagePath = '/api/projects/{projectId}/smart-button-messages';
  const messageButtonDocumentId = { ...text, maxLength:64, pattern:'^(?!(?:__proto__|prototype|constructor)$)[A-Za-z0-9_-]{1,64}$' };
  const messageMembers = { type:'array', items:object({ id:{ ...text, pattern:'^wps:[a-f0-9]{64}$' }, name:{ ...text, maxLength:128 } }) };
  const messageButtonStatus = add(buttonMessagePath, 'get', 'Check whether an editor can configure WPS collaboration messages', {
    responseSchema:object({ available:{ type:'boolean' },
      groups:{ type:'array', maxItems:SMART_BUTTON_MESSAGE_GROUP_LIMIT, items:object({ id:messageButtonDocumentId, label:{ ...text, maxLength:128 } }) },
      members:messageMembers, interactive:{ const:true }, interactiveMembers:messageMembers,
    }, ['available','groups','members']),
  });
  messageButtonStatus.description = 'Group aliases and same-company members are limited to the current WPS project. Interactive messages are available only with a configured signed WPS callback, and only to current project editors. Raw WPS internal IDs and credentials remain on the server.';
  const messageButtonSend = add(buttonMessagePath, 'post', 'Send a saved smart-table button action through WPS collaboration', {
    requestContent:{ 'application/json':{ schema:{ ...object({
      sourceId:{ ...text, pattern:SMART_BUTTON_MESSAGE_SOURCE_PATTERN.source },
      tableId:messageButtonDocumentId, fieldId:messageButtonDocumentId, recordId:messageButtonDocumentId,
      expectedAction:SMART_WPS_MESSAGE_ACTION_SCHEMA, requestId:{ ...text, pattern:SMART_BUTTON_MESSAGE_REQUEST_PATTERN.source },
    }), additionalProperties:false } } },
    responseSchema:{ oneOf:[
      object({ sent:{ const:true }, messageId:{ ...text, maxLength:256 } }),
      object({ sent:{ const:true }, count:{ type:'integer', minimum:2, maximum:SMART_BUTTON_MESSAGE_RECIPIENT_LIMIT } }),
    ] },
  });
  messageButtonSend.description = 'Requires an active WPS enterprise editor and a configured application robot in the same company. The saved action and record supply recipients and content. WPS acknowledges the send request. Five-minute same-actor request deduplication lasts for the server process.';
  const airScriptButtonPath = '/api/projects/{projectId}/smart-button-scripts';
  const airScriptList = add(airScriptButtonPath, 'get', 'List the AirScript aliases registered for a project', {
    responseSchema:object({ scripts:{ type:'array', maxItems:100, items:object({ id:messageButtonDocumentId, label:{ ...text, maxLength:100 },
      fieldArgs:{ type:'array', maxItems:SMART_AIR_SCRIPT_ARGUMENT_LIMIT, uniqueItems:true, items:{ ...text, pattern:SMART_AIR_SCRIPT_ARGUMENT_NAME.source } },
      resultArgs:{ type:'array', maxItems:SMART_AIR_SCRIPT_ARGUMENT_LIMIT, uniqueItems:true, items:{ ...text, pattern:SMART_AIR_SCRIPT_ARGUMENT_NAME.source } },
      shareResult:{ const:true },
    }, ['id','label']) } }),
  });
  airScriptList.description = 'Requires an active WPS editor in the project owner’s company. The registry exposes aliases, labels and the permitted field and script result bindings.';
  const airScriptRun = add(airScriptButtonPath, 'post', 'Run the registered AirScript of a saved smart-table button', {
    requestContent:{ 'application/json':{ schema:{ ...object({
      sourceId:{ ...text, pattern:SMART_BUTTON_MESSAGE_SOURCE_PATTERN.source },
      tableId:messageButtonDocumentId, fieldId:messageButtonDocumentId, recordId:messageButtonDocumentId,
      requestId:{ ...text, pattern:SMART_BUTTON_MESSAGE_REQUEST_PATTERN.source }, expectedRevision:{type:'integer',minimum:0},
      expectedAction:{ anyOf:[SMART_AIR_SCRIPT_ACTION_SCHEMA, SMART_AIR_SCRIPT_SEQUENCE_SCHEMA] },
    }), additionalProperties:false } } },
    responseSchema:{ anyOf:[
      object({ executed:{ const:true }, completed:{ type:'integer', minimum:2, maximum:SMART_BUTTON_MAX_STEPS },
        total:{ type:'integer', minimum:2, maximum:SMART_BUTTON_MAX_STEPS } }, ['executed']),
      object({ executed:{ const:false }, completed:{ type:'integer', minimum:0, maximum:SMART_BUTTON_MAX_STEPS - 1 },
        total:{ type:'integer', minimum:2, maximum:SMART_BUTTON_MAX_STEPS }, reason:{ enum:[
          'AIR_SCRIPT_CHANGED','AIR_SCRIPT_STOPPED','AIR_SCRIPT_REJECTED','AIR_SCRIPT_FAILED','AIR_SCRIPT_UNKNOWN',
          'AIR_SCRIPT_RESULT_UNAVAILABLE','AIR_SCRIPT_ARGUMENT_TOO_LARGE',
        ] } }),
    ] },
  });
  airScriptRun.description = 'Runs one registered WPS script or an ordered sequence of registered scripts. An earlier script’s text result can supply an argument when both registry entries permit the binding. Editor access and the saved revision are checked before each step. The receipt reports execution status.';
  const contactCursor = { ...text, pattern: '^d_[a-f0-9]{32}$' };
  const enterpriseContacts = add('/api/projects/{projectId}/wps-enterprise-contacts', 'get', 'Read a page of eligible enterprise contacts', {
    parameters: [query('cursor', contactCursor, 'Opaque continuation issued to this project session and search'),
      query('q', { ...text, maxLength:256 }, 'Name substring across the authorized directory. Continue with the same q and nextCursor even when contacts is empty.')],
    headers: { 'Cache-Control': { schema: { const: 'no-store' } } },
    responseSchema: object({ available: { type: 'boolean' }, contacts: { type: 'array', maxItems: 50, items: object({
      id: { ...text, pattern: '^wps:[a-f0-9]{64}$' }, name: { ...text, minLength: 1, maxLength: 128 },
      avatarUrl: { ...text, format: 'uri', maxLength: 2048, description: 'Optional HTTPS WPS avatar available to the authenticated directory session.' },
    }, ['id', 'name']) }, nextCursor: contactCursor }, ['available', 'contacts']),
  });
  enterpriseContacts.description = 'Requires an active WPS editor project session in the configured company. The application queries its configured department tree when enterprise contacts are enabled. The response contains names, opaque identifiers and available WPS avatar URLs.';
  const partnerHandle = { ...text, pattern: '^p_[a-f0-9]{32}$' };
  const partnerContacts = add('/api/projects/{projectId}/wps-partner-contacts', 'get', 'Browse related WPS organizations, departments and contacts', {
    parameters: [
      query('kind', { enum: ['partners', 'departments', 'contacts'] }, 'Type of entries to list.', true),
      query('parent', partnerHandle, 'Organization or department handle. Required for departments and contacts. Omit for partners.'),
      query('cursor', contactCursor, 'Continuation issued for this project session, entry type and parent.'),
    ],
    headers: { 'Cache-Control': { schema: { const: 'no-store' } } },
    responseSchema: object({ available: { type: 'boolean' }, items: { type: 'array', maxItems: 50, items: object({
      id: { oneOf: [partnerHandle, { ...text, pattern: '^wps-partner:[a-f0-9]{64}$' }] },
      name: { ...text, minLength: 1, maxLength: 128 },
    }) }, nextCursor: contactCursor }, ['available', 'items']),
  });
  partnerContacts.description = 'Requires an active WPS editor project session in the configured company. Enabled separately from the enterprise directory. Organization and department handles expire after ten minutes. Contacts have opaque identifiers scoped to the organization relationship.';
  const privateHeaders = { 'Cache-Control': { schema: { const: 'no-store' } } };
  const contactRecipients = add('/api/projects/{projectId}/smart-notifications/recipients', 'get', 'List authorized WPS project contacts', {
    headers: privateHeaders,
    parameters: [query('scope', { const: 'participants' }, 'When supplied, include only members with a current verified project session.')],
    responseSchema: object({ contacts: { type: 'array', items: object({
      id: { ...text, pattern: '^wps:[a-f0-9]{64}$' }, name: { ...text, minLength: 1, maxLength: 128 },
      avatarUrl: { ...text, format: 'uri-reference', maxLength: 2048 },
    }, ['id', 'name']) } }),
  });
  contactRecipients.description = 'Requires an active WPS editor project session. The complete directory is filtered by the current project access policy. When scope is participants, the directory also checks that each member has a current verified session in this project.';
  const cancelContactReminder = add('/api/projects/{projectId}/smart-notifications/cancel-contact', 'post', 'Cancel a pending contact reminder batch', {
    headers:privateHeaders,
    requestContent:{ 'application/json':{ schema:object({ batchId:{ ...text, pattern:'^cr_[a-f0-9]{32}$' } }) } },
    responseSchema:object({ canceled:{ const:true } }),
  });
  cancelContactReminder.description = 'Requires the current WPS project editor who scheduled the batch. Cancellation before its deadline removes the pending reminders and preserves saved table values.';
  const enterpriseTemplatesPath = '/api/projects/{projectId}/smart-field-templates/enterprise';
  const enterpriseTemplateId = { ...text, pattern:'^fte_[a-f0-9]{32}$' };
  const enterpriseTemplateField = {
    ...object({ title:text, type:text }),
    description: 'Portable smart-table field settings without a field ID. Current table and project references are rejected.',
  };
  const enterpriseTemplate = object({ id:enterpriseTemplateId, field:enterpriseTemplateField, owned:{ type:'boolean' } });
  const templateScope = 'Requires an active WPS editor project session. The library is scoped to the verified WPS application and company.';
  const enterpriseTemplateList = add(enterpriseTemplatesPath, 'get', 'List enterprise smart-table field templates', {
    headers:privateHeaders, responseSchema:object({ templates:{ type:'array', items:enterpriseTemplate } }),
  });
  enterpriseTemplateList.description = templateScope;
  const enterpriseTemplateShare = add(enterpriseTemplatesPath, 'post', 'Share a smart-table field template to the current enterprise', {
    headers:privateHeaders, requestContent:{ 'application/json':{ schema:object({ field:enterpriseTemplateField }) } },
    responseSchema:object({ template:enterpriseTemplate }),
  });
  enterpriseTemplateShare.description = templateScope + ' Sharing the same title and field type again updates the current author’s template.';
  const enterpriseTemplateUnshare = add(enterpriseTemplatesPath + '/unshare', 'post', 'Withdraw an author-owned enterprise field template', {
    headers:privateHeaders, requestContent:{ 'application/json':{ schema:object({ id:enterpriseTemplateId }) } },
    responseSchema:object({ removed:{ const:true } }),
  });
  enterpriseTemplateUnshare.description = templateScope + ' Only the author can withdraw a shared template. A repeated withdrawal succeeds.';
  const cloudPath = '/api/projects/{projectId}/wps-cloud-files';
  const cloudSecurity = [{ projectSession: [], wpsIdentitySession: [] }];
  const cloudHeaders = { 'Cache-Control': { schema: { const: 'no-store' } } };
  const cloudContext = 'Requires an active WPS project editor session and the WPS browser identity that issued it.';
  const cloudReaderContext = 'Requires an active WPS reader or editor project session and the WPS browser identity that issued it.';
  const cloudId = { ...text, minLength: 1, maxLength: 128, pattern: '^[A-Za-z0-9_-]+$' };
  const cloudFileId = { ...cloudId, not: { const: '0' } };
  const cloudName = { ...text, minLength: 1, maxLength: 255 };
  const cloudCursor = { ...text, minLength: 1, maxLength: 1024, pattern: '^[!-~]+$' };
  const cloudEntry = (kind, properties = {}) => ({
    ...object({ kind: { const: kind }, driveId: cloudFileId, name: cloudName, ...properties }), additionalProperties: false,
  });
  const cloudAuthStatus = object({ available: { type: 'boolean' }, authorized: { type: 'boolean' } });
  const cloudViews = ['recent', 'personal', 'shared', 'starred', 'frequent', 'libraries', 'folder', 'all'];
  const cloudListParameters = (relation = false) => [
    query('view', { enum: relation ? [...cloudViews, 'sharedByMe'] : cloudViews }, 'File source to browse. The all view requires a file-name query.', true),
    query('query', { ...text, maxLength: 160 }, relation
      ? 'File name search. The all view searches across accessible drives and requires a non-blank query. Library and folder searches filter the current page.'
      : 'File name search. Library and folder searches filter the current page.'),
    query('cursor', cloudCursor, 'Opaque continuation cursor from this source.'),
    query('driveId', cloudFileId, 'Required for folder view and accepted only in that view.'),
    query('parentId', { ...cloudId, default: '0' }, 'Folder ID for folder view. Omit or send 0 for the root.'),
  ];
  const cloudListResult = object({
    items: { type: 'array', maxItems: 50, items: { oneOf: [
      cloudEntry('file', { fileId: cloudFileId, selectable: { type: 'boolean' } }),
      cloudEntry('folder', { fileId: cloudFileId }),
      cloudEntry('library'),
    ] } },
    nextCursor: cloudCursor,
  }, ['items']);
  const cloudStatus = add(cloudPath + '/status', 'get', 'Read WPS cloud file authorization status', {
    security: cloudSecurity, headers: cloudHeaders, responseSchema: cloudAuthStatus,
  });
  cloudStatus.description = cloudReaderContext + ' An available feature can require a new grant before browsing or downloading.';
  const cloudList = add(cloudPath, 'get', 'Browse authorized WPS cloud files and folders', {
    security: cloudSecurity, headers: cloudHeaders,
    parameters: cloudListParameters(), responseSchema: cloudListResult,
  });
  cloudList.description = cloudContext + ' Browsing requires a current cloud file grant. The all view searches file names across accessible WPS drives. Results omit provider credentials and original links. When present, nextCursor continues this source.';
  const selectionEntry = { ...object({ driveId: cloudFileId, fileId: cloudFileId }), additionalProperties: false };
  const cloudOriginalUrl = { ...text, format: 'uri', maxLength: 4096 };
  const cloudSelect = add(cloudPath + '/select', 'post', 'Resolve selected files to their permitted WPS original links', {
    security: cloudSecurity, headers: cloudHeaders,
    requestContent: { 'application/json': { schema: {
      ...object({ entries: { type: 'array', minItems: 1, maxItems: WPS_CLOUD_SELECTION_LIMIT, uniqueItems: true, items: selectionEntry } }),
      additionalProperties: false,
    } } },
    responseSchema: object({ files: { type: 'array', minItems: 1, maxItems: WPS_CLOUD_SELECTION_LIMIT,
      items: object({ name: cloudName, url: cloudOriginalUrl, wpsSource: SMART_WPS_RELATION_SOURCE_SCHEMA }) } }),
  });
  cloudSelect.description = cloudContext + ' Requires a current cloud file grant. The entire selection is rejected if any original is unavailable. Returns stable original links and their WPS file identifiers.';
  const cloudDownload = add(cloudPath + '/download', 'post', 'Read a temporary download link for a saved WPS attachment', {
    security: cloudSecurity, headers: cloudHeaders,
    requestContent: { 'application/json': { schema: { ...object({ url: cloudOriginalUrl,
      wpsSource: SMART_WPS_RELATION_SOURCE_SCHEMA }), additionalProperties: false } } },
    responseSchema: object({ url: { ...text, format: 'uri' } }),
  });
  cloudDownload.description = cloudReaderContext + ' Requires a current cloud file grant and permission to download the WPS original. The exact original link and file identifiers must belong to an attachment in the current saved project before and after reading the download information. The returned URL is transient.';
  const relationPath = '/api/projects/{projectId}/wps-cloud-relations';
  const relationContext = cloudReaderContext;
  const relationStatus = add(relationPath + '/status', 'get', 'Read WPS association source authorization status', {
    security: cloudSecurity, headers: cloudHeaders, responseSchema: cloudAuthStatus,
  });
  relationStatus.description = relationContext + ' Authorization is scoped to the current account and browser session.';
  const relationList = add(relationPath, 'get', 'Browse WPS cloud files for a one-way association', {
    security: cloudSecurity, headers: cloudHeaders, parameters: cloudListParameters(true), responseSchema: cloudListResult,
  });
  relationList.description = cloudContext + ' Requires a current multidimensional-table grant. WPS file-name search is limited to .dbt files. File and data-table permissions are verified when a file is selected.';
  schemas.WpsRelationSourceRequest = {
    ...object({ entries: { type: 'array', minItems: 1, maxItems: 1, items: SMART_WPS_RELATION_SOURCE_SCHEMA } }),
    additionalProperties: false,
  };
  schemas.WpsRelationReadRequest = {
    ...schemas.WpsRelationSourceRequest,
    properties: {
      ...schemas.WpsRelationSourceRequest.properties,
      refresh: { type: 'boolean', description: 'Advance the last successful sync time even when the source is unchanged.' },
    },
  };
  schemas.WpsRelationSourceResponse = object({ source: object({
    id: { ...text, pattern: SMART_WPS_RELATION_SOURCE_ID_PATTERN },
    wpsSource: SMART_WPS_RELATION_SOURCE_SCHEMA,
    title: { ...text, minLength: 1, maxLength: 256 },
    document: { $ref: '#/components/schemas/Block/properties/smartTable' },
    url: { ...text, format: 'uri', pattern: WPS_CLOUD_ORIGINAL_LINK_PATTERN },
    warnings: { type: 'array', items: text },
    updatedAt: { type: 'string', format: 'date-time', description: 'Last successful sync time for this grant, project, and source.' },
  }, ['id', 'wpsSource', 'title', 'document', 'updatedAt']) });
  const relationSourceOptions = {
    security: cloudSecurity, headers: cloudHeaders,
    requestSchema: 'WpsRelationSourceRequest', responseSchema: ref('WpsRelationSourceResponse'),
  };
  const relationSelect = add(relationPath + '/select', 'post', 'Read the selected WPS multidimensional-table source for association setup', relationSourceOptions);
  relationSelect.description = cloudContext + ' Requires a current multidimensional-table grant and WPS source access. Returns a transient projection of the readable source. Confirm and save the field in the regular project workflow.';
  const relationRead = add(relationPath + '/read', 'post', 'Refresh a saved WPS association source', {
    ...relationSourceOptions, requestSchema: 'WpsRelationReadRequest',
  });
  relationRead.description = relationContext + ' The caller needs a separate multidimensional-table grant and WPS source access. The source must be referenced by a saved table in the current project before and after the read. A successful project owner refresh can start background checks for enabled content-change reminders while the grant remains valid. Checks compare manual association titles and derived results. When a reminder depends on multiple WPS sources, checks read the complete source group under the same owner grant and project revision before comparing results. Comparison fingerprints stay in server memory. Source values are not stored in the project or inbox.';
  const wikiId = { ...text, pattern: '^(?!0$)[A-Za-z0-9_-]{1,1024}$' };
  const wikiPath = relationPath + '/wiki';
  const wikiStatus = add(wikiPath + '/status', 'get', 'Read WPS knowledge base authorization status', {
    security: cloudSecurity, headers: cloudHeaders, responseSchema: cloudAuthStatus,
  });
  wikiStatus.description = relationContext + ' Reports the separate Wiki browsing grant.';
  const wikiList = add(wikiPath, 'get', 'Browse WPS knowledge base folders and files for a one-way association', {
    security: cloudSecurity, headers: cloudHeaders,
    parameters: [query('spaceId', wikiId, 'Knowledge base ID. Omit to list knowledge bases.'),
      query('nodeId', wikiId, 'Folder ID. Omit to browse the knowledge base root.'),
      query('query', { ...text, maxLength: 160 }, 'Filter the current page by name.'),
      query('cursor', cloudCursor, 'Opaque continuation cursor from this directory.')],
    responseSchema: object({ items: { type: 'array', maxItems: 50, items: object({ kind: { enum: ['library', 'folder', 'file'] },
      spaceId: wikiId, nodeId: wikiId, name: cloudName, selectable: { type: 'boolean' } }, ['kind', 'spaceId', 'name']) },
    nextCursor: cloudCursor }, ['items']),
  });
  wikiList.description = cloudContext + ' Requires the account’s Wiki browsing grant.';
  const wikiSelect = add(wikiPath + '/select', 'post', 'Read a WPS multidimensional table selected from a knowledge base', {
    security: cloudSecurity, headers: cloudHeaders,
    requestContent: { 'application/json': { schema: { ...object({ spaceId: wikiId, nodeId: wikiId }), additionalProperties: false } } },
    responseSchema: ref('WpsRelationSourceResponse'),
  });
  wikiSelect.description = cloudContext + ' Requires both the Wiki and multidimensional-table grants. Resolves the original file and checks its permissions before reading the table.';
  add(base,'delete','Delete a non-WPS project as its verified creator after revision and name confirmation',{
    requestContent:{'application/json':{schema:object({expectedRevision:integer,confirmName:{...text,minLength:1,maxLength:120},requestId:{...text,minLength:1,maxLength:128},expectedAssetIds:{type:'array',items:{...text,pattern:'^a_[a-f0-9]{32}$'},maxItems:60000}},['expectedRevision','confirmName','requestId'])}},
    responseSchema:object({ok:{const:true},deleted:{const:true},projectId:id,revision:integer,trashId:text})
  });
  add(`${base}/spreadsheets/parse`,'post','Parse Excel/WPS/CSV/ODS or LuojianWorkspace workbook JSON without changing the project',{
    requestContent:{'application/octet-stream':{schema:binary}},parameters:[query('filename',{...text,maxLength:255},'Original filename; maximum upload 10 MiB',true)],responseSchema:envelope({workbook:schemas.Block.properties.workbook,warnings:{type:'array',items:text}})
  });
  for(const kind of ['spreadsheets','plots'])add(`${base}/${kind}/evaluate`,'post','Evaluate temporary parameters or spreadsheet cells without persistence',{
    requestContent:{'application/json':{schema:{type:'object',properties:{pageId:id,blockId:id,resourceId:id,...(kind==='plots'?{plot:schemas.Block.properties.plot,parameters:{type:'object',additionalProperties:{type:'number'}}}:{workbook:schemas.Block.properties.workbook,sheetId:text,cells:{type:'array',maxItems:500,items:text}})},additionalProperties:false}}},responseSchema:{type:'object'}
  });
  const boardPage=envelope({resource:object({id,name:text}),format:schemas.BoardQuery.properties.format,totalCount:integer,filteredCount:integer,
    offset:integer,nextOffset:{anyOf:[integer,{type:'null'}]}});
  const boardItem=ref('ResourcePatch/properties/board/properties/elements/items');
  const coordinate={type:'number'};
  const strokeSummary=object({id,kind:{const:'stroke'},pen:text,width:coordinate,color:text,parentId:id,
    tags:schemas.BoardQuery.properties.tags,pointCount:integer,bounds:object({x:coordinate,y:coordinate,w:coordinate,h:coordinate})},
    ['id','kind','width','color','pointCount','bounds']);
  add(`${base}/boards/query`,'post','Read board objects by ID, frame, tags, text and connectivity, or list tag counts',{
    requestContent:{'application/json':{schema:ref('BoardQuery')}},
    responseSchema:{...boardPage,properties:{...boardPage.properties,
      elements:{type:'array',items:{oneOf:[boardItem,strokeSummary]}},distances:{type:'object',additionalProperties:integer},
      tags:{type:'array',items:object({tag:text,count:integer})},
    },oneOf:[{required:['elements']},{required:['tags']}]},
  });
  add(`${base}/smart-tables/query`,'post','Read smart-table fields and computed records from a saved view, with pagination',{
    requestContent:{'application/json':{schema:ref('SmartTableQuery')}},
    responseSchema:envelope({table:object({id:text,title:text}),view:object({id:text,title:text,type:text}),
      fields:{type:'array',items:object({id:text,title:text,type:text})},
      records:{type:'array',items:object({id:text,values:{type:'object',additionalProperties:true},issues:{type:'array',items:{type:'object'}}},['id','values'])},
      totalCount:integer,filteredCount:integer,nextOffset:{anyOf:[integer,{type:'null'}]},
    }),
  });
  add(`${base}/spreadsheets/export`,'post','Export a workbook as XLSX or CSV',{
    requestContent:{'application/json':{schema:object({pageId:id,blockId:id,resourceId:id,workbook:schemas.Block.properties.workbook,format:{enum:['xlsx','csv']},sheetId:text},['format'])}},responseType:'application/octet-stream',responseSchema:binary
  });
  const release=object({
    serviceVersion:text,installedVersion:{type:['string','null']},previousVersion:{type:['string','null']},
    state:{enum:['unverified','unknown','aligned','controller_mismatch','service_mismatch','updating','rolling_back','reloading','interrupted']},
    interrupted:{type:['boolean','null']},readOnly:{const:true},
    controllers:{type:'array',items:object({kind:{enum:['local','remote']},version:text,at:integer,
      operation:{enum:['update','rollback','reload',null]}})},
  });
  const reads = [
    ['/version-status','Read service, installed and recently verified controller versions without management access',{release}],
    ['/archives','Find stored documents by title without opening their contents',{
      items:{type:'array',items:object({id,title:text,kind:text,parentId:{anyOf:[id,{type:'null'}]},at:{type:'string',format:'date-time'},bytes:integer,size:integer})},
      total:integer,nextOffset:{type:['integer','null']},
    }],
    ['', 'Read project snapshot', { project: ref('Project') }],
    ['/home', 'Read homepage layout', { home: ref('Home') }],
    ['/pages', 'List pages', { pages: { type: 'array', items: ref('Page') } }],
    ['/pages/{pageId}', 'Read page and breadcrumbs', { page: ref('Page'), breadcrumbs: { type: 'array', items: object({ id, title: text }) } }],
    ['/pages/{pageId}/blocks', 'List page blocks', { pageId: id, blocks: { type: 'array', items: ref('Block') } }],
    ['/pages/{pageId}/blocks/{blockId}', 'Read content block', { pageId: id, block: ref('Block') }],
    ['/pages/{pageId}/backlinks', 'Read backlinks', { pageId: id, backlinks: { type: 'array', items: { type: 'object' } } }],
    ['/resources', 'List independent structured resources', { resources: { type: 'array', items: ref('Resource') } }],
    ['/resources/{resourceId}', 'Read independent structured resource', { resource: ref('Resource') }],
    ['/documents', 'List graph documents', { documents: { type: 'array', items: ref('Document') } }],
    ['/documents/{documentId}', 'Read graph document', { document: ref('Document') }],
    ['/documents/{documentId}/analyze', 'Analyze graph relationships', { documentId: id, analysis: { type: 'object' } }],
    ['/search', 'Search active pages', { results: { type: 'array', items: { type: 'object' } } }],
    ['/tags', 'List visible page tags by usage', {items:{type:'array',items:object({name:text,count:integer})},untagged:integer,total:integer,nextOffset:{anyOf:[integer,{type:'null'}]}}],
    ['/layout', 'Read authored layout, block spans, graph coordinates and release status', { release, home: ref('Home'), pages: { type: 'array', items: { type: 'object' } }, documents: { type: 'array', items: { type: 'object' } } }],
    ['/export.json', 'Export project JSON', { format: { const: 'linkweave-project' }, version: { const: 2 }, project: ref('Project') }],
  ];
  for (const [suffix, summary, properties] of reads) {
    const responseSchema = envelope(properties);
    if (properties.blocks || properties.block) {
      responseSchema.properties.paragraphAuthors = { ...ref('ParagraphAuthors'), readOnly: true,
        description:'Only the paragraph authors of the returned blocks, when recorded.' };
    }
    add(`${base}${suffix}`, 'get', summary, { responseSchema });
  }
  for(const name of ['archives','tags'])paths[`${base}/${name}`].get.parameters.push(query('query',{...text,maxLength:160}),query('offset',integer),
    query('limit',{type:'integer',minimum:1,maximum:100,default:30}));
  paths[`${base}/pages`].get.parameters.push(query('archived', { enum: ['false', 'true', 'all'], default: 'false' }), query('parentId', text, 'Parent ID, or literal null for root pages'));
  paths[`${base}/search`].get.parameters.push(...['q', 'tag'].map(name => query(name, { ...text, maxLength: 1000 })));
  paths[`${base}/search`].get.parameters.push(query('untagged',{type:'boolean'},'Only pages without tags. Overrides tag.'));
  add(`${base}/pages/{pageId}/markdown`, 'get', 'Export page Markdown', { responseType: 'text/markdown', responseSchema: text });
  add(`${base}/markdown`, 'get', 'Export project Markdown with layout and resource references', { responseType: 'text/markdown', responseSchema: text });
  add(`${base}/resources/{resourceId}/markdown`, 'get', 'Export resource Markdown', { responseType: 'text/markdown', responseSchema: text });
  add(`${base}/documents/{documentId}/markdown`, 'get', 'Export diagram Markdown with layout', { responseType: 'text/markdown', responseSchema: text });
  add(`${base}/documents/{documentId}/mermaid`, 'get', 'Export graph Mermaid', { responseType: 'text/plain', responseSchema: text });
  add(`${base}/operations`, 'post', 'Apply atomic native operations', { requestSchema: 'OperationRequest', responseSchema: ref('MutationResponse') });
  add(`${base}/actions`, 'post', 'Compile and apply a high-level command', { requestSchema: 'ActionRequest', responseSchema: ref('MutationResponse') });
  add(`${base}/mindmaps/parse`, 'post', 'Parse a mindmap file without modifying the project', {
    requestContent: Object.fromEntries(['application/octet-stream','application/zip','application/x-xmind','application/xml','text/xml','text/plain','text/markdown','application/json'].map(type=>[type,{schema:{...binary,description:'Raw file bytes: XMind ZIP at most 16 MiB, plain text at most 8 MiB. Not multipart or a Base64 envelope.'}}])),
    parameters:[query('filename',{...text,minLength:1,maxLength:256},'Original filename, for example plan.xmind, branches.mm, outline.opml or topics.md',true)],
    responseSchema:envelope({documents:{type:'array',items:ref('Document')},warnings:{type:'array',items:object({code:text,message:text})},stats:{type:'object'}}),
  });
  add(`${base}/render/layout`, 'post', 'Measure actual reader layout in an isolated browser', { requestSchema: 'RenderRequest', responseSchema: ref('RenderResponse') });
  add(`${base}/render/screenshot`, 'post', 'Return matching layout and Base64 PNG', { requestSchema: 'RenderRequest', responseSchema: ref('ScreenshotResponse') });
  add(`${base}/render/screenshot.png`, 'post', 'Download rendered PNG', { requestSchema: 'RenderRequest', responseType: 'image/png', responseSchema: binary,
    headers: { 'X-WenShu-Project-Id': { schema: id }, 'X-WenShu-Revision': { schema: integer } } });

  const mediaTypes = Object.keys(PROJECT_ASSET_MIME_EXTENSIONS);
  add(`${base}/assets`, 'get', 'List project media', { responseSchema: object({ assets: { type: 'array', items: ref('MediaAsset') } }) });
  add(`${base}/assets`, 'post', 'Upload raw media bytes. MP4, MOV, MP3 and FLAC support up to 6 GB per file.', {
    status: 201, requestContent: Object.fromEntries([...mediaTypes, 'application/octet-stream'].map(type => [type, { schema: binary }])),
    parameters: [query('name', { ...text, minLength: 1, maxLength: 255 }, 'Supply name or X-File-Name. Query name takes precedence.'),
      { name: 'X-File-Name', in: 'header', required: false, schema: { ...text, minLength: 1 }, description: 'URL-encoded filename when name is absent. For application/octet-stream the extension selects a supported MIME; binary signatures are still verified.' },
      { name: 'Idempotency-Key', in: 'header', required: false, schema: { ...text, pattern: '^[A-Za-z0-9_-]{1,128}$' }, description: 'Within the current project session, reusing the key with the same filename, MIME, and bytes returns the same asset. Different content or filename returns 409.' }],
    responseSchema: object({ asset: ref('MediaAsset') }),
  });
  add(`${base}/assets/{assetId}`, 'put', 'Replace the bytes at an existing attachment URL and create one project revision', {
    requestContent: Object.fromEntries(mediaTypes.map(type => [type, {schema:binary}])),
    parameters:[
      {name:'X-Expected-Revision',in:'header',required:true,schema:integer},
      {name:'Idempotency-Key',in:'header',required:true,schema:{...text,pattern:'^[A-Za-z0-9_-]{1,128}$'}},
      {name:'X-Asset-Sha256',in:'header',required:true,schema:{...text,pattern:'^[a-f0-9]{64}$'}},
    ],
    responseSchema:object({projectId:id,revision:integer,asset:ref('MediaAsset')}),
  });
  for (const method of ['get', 'head']) {
    const operation = add(`${base}/assets/{assetId}`, method, 'Read authorized media; supports one byte range', {
      responseType: 'application/octet-stream', responseSchema: binary,
      parameters: [query('download', { const: '1' }, 'Force a named download, including for inline media.'),
        query('preview', { const: '1' }, 'Allow an authorized PDF to be displayed inline. A forced download takes precedence.'),
        { name: 'Range', in: 'header', required: false, schema: text, description: 'Single range, e.g. bytes=0-1023' },
        { name:'If-Match',in:'header',required:false,schema:text,description:'Pin a preceding HEAD or GET ETag across ranges.' }],
      headers: {ETag:{schema:text}, 'Content-Disposition': { schema: text, description: 'Inline for native preview types and PDFs requested with preview=1, otherwise a named attachment.' } },
    });
    if (method === 'get') operation.responses[200].content = Object.fromEntries(mediaTypes.map(type => [type, { schema: binary }]));
    operation.responses[206] = { ...operation.responses[200], description: 'Partial content' };
    operation.responses[416] = { description: 'Unsatisfiable or unsupported byte range' };
    operation.responses[412] = { description:'Attachment version changed' };
  }
  add(`${base}/export`, 'get', 'Download a complete project ZIP', {
    security: [{ projectSession: [] }, { downloadTicket: [] }], responseType: 'application/zip', responseSchema: binary,
    parameters: [query('ticket', text, 'Optional one-use capability from export-ticket; replaces Authorization for this download')],
  });
  add(`${base}/export-ticket`, 'post', 'Prepare one-use ZIP download URL', { status: 201, responseSchema: object({ url: text, filename: text, revision: integer, expiresAt: { ...text, format: 'date-time' } }) });
  add('/api/v1/project-imports', 'post', 'Preflight a complete ZIP backup without creating a project', {
    security: [], status: 201, requestContent: { 'application/zip': { schema: binary } }, responseSchema: ref('ImportTicket'),
  });
  add('/api/v1/project-imports/{importId}', 'get', 'Inspect preflight or recover completed import result', {
    security: [{ importSession: [] }], responseSchema: ref('ImportStatus'),
  });
  add('/api/v1/project-imports/{importId}', 'delete', 'Cancel or clean up a ZIP import ticket', {
    security: [{ importSession: [] }], responseSchema: object({ ok: { const: true } }),
  });
  add('/api/v1/project-imports/{importId}/commit', 'post', 'Restore validated ZIP as a new project; replay returns the same result', {
    security: [{ importSession: [] }], status: 201, requestSchema: 'ImportCommitRequest', responseSchema: ref('SessionResponse'),
  });
  return { openapi: '3.1.0', info: { title: '络简 API', version,
    description: 'HTTP mutations require exact expectedRevision and a requestId scoped to the authenticated project session. Successful retries return the current snapshot and the original action result. Dry runs do not save or reserve IDs. The browser interface and legacy WebSocket protocol remain available.' },
    servers: [{ url: '/', description: 'The current LuojianWorkspace LAN server' }], paths,
    components: { schemas, securitySchemes: {
      projectSession: { type: 'http', scheme: 'bearer', description: 'Project session from create, join, or an access policy update; expires after 24h, server restart, project deletion, or another access policy update.' },
      importSession: { type: 'http', scheme: 'bearer', description: 'Independent short-lived import token from ZIP preflight; not a project session.' },
      downloadTicket: { type: 'apiKey', in: 'query', name: 'ticket', description: 'One-use download capability returned by export-ticket.' },
      wpsIdentitySession:{type:'apiKey',in:'cookie',name:'lw_wps_identity',description:'HttpOnly server-side WPS identity session issued only through the validated OAuth callback. Bound to app/account and provider expiry.'},
    } },
  };
}
