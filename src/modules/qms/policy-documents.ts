export const EMPLOYEE_LEAVE_POLICY_CODE = 'EMPLOYEE_LEAVE_POLICY';
export const SALARY_POLICY_CODE = 'SALARY_POLICY';
export const FINANCE_POLICY_CODE = 'FINANCE_POLICY';
export const PURCHASE_POLICY_CODE = 'PURCHASE_POLICY';

export const FORM_FILE_KEYS = [
  'TYPE:REPORT',
  'TYPE:PLAN',
  'NAME:lab daily audit roster',
  'NAME:qc weekly audit plan',
  'NAME:qa qc weekly audit roster',
  'NAME:reagent preparation sheet',
  'NAME:assay specific qc worksheet',
  'NAME:experiment planning sheet',
  'NAME:cover letter for batch processed',
  'NAME:batch id generation',
  'NAME:file closure certificate',
  'NAME:testing consumables',
  'NAME:change control form',
  'NAME:employee memorandum',
  'NAME:employee memorandum insyra',
] as const;

export type PolicyBlock =
  | { kind: 'heading'; text: string }
  | { kind: 'subheading'; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'bullets'; items: string[] }
  | { kind: 'note'; text: string }
  | { kind: 'table'; headers: string[]; rows: string[][]; widths?: number[] };

export type PolicyAuthorisation = {
  preparedBy: string;
  verifiedBy: string;
  approvedBy: string;
  heading: string;
};

export type QmsPolicyDocument = {
  code: string;
  departmentCode: 'HR' | 'FINANCE';
  departmentLabel: string;
  name: string;
  title: string;
  documentType: 'POLICY';
  version: string;
  fileKey: string;
  printedDepartment: string;
  preparedBy: string;
  effectiveDate: string;
  blocks: PolicyBlock[];
  authorisation: PolicyAuthorisation;
};

const DIRECTOR_APPROVAL = 'Director / Authorised Management Representative';

export const QMS_POLICY_DOCUMENTS: readonly QmsPolicyDocument[] = [
  {
    code: EMPLOYEE_LEAVE_POLICY_CODE,
    departmentCode: 'HR',
    departmentLabel: 'Human Resources (HR)',
    name: 'Employee Leave Policy',
    title: 'EMPLOYEE LEAVE POLICY',
    documentType: 'POLICY',
    version: '001',
    fileKey: 'NAME:employee leave policy',
    printedDepartment: 'HR & Administration',
    preparedBy: 'General Administration In-charge',
    effectiveDate: '01st January 2027',
    blocks: [
      { kind: 'heading', text: '1. Purpose and scope' },
      {
        kind: 'paragraph',
        text: 'To establish a uniform process for employee leave, timely communication, workforce planning, approval and accurate attendance records. This policy applies to all employees of 30M Genomics, subject to applicable employment terms and statutory requirements.',
      },
      { kind: 'heading', text: '2. Leave entitlement and conditions' },
      {
        kind: 'table',
        headers: ['Leave category', 'Proposed company entitlement / conditions'],
        widths: [0.24, 0.76],
        rows: [
          [
            'Casual Leave (CL)',
            'Employees receive Casual Leave by quarter: 2 days from January to March, 2 days from April to June, 2 days from July to September, and 1 day from October to December, making a total of 07 days CL per year. Unused Casual Leave carries forward to the next quarter of the same year and lapses at year end. One Casual Leave request may be at most 2 working days. Before applying for leave at least 48 hours in advance employees must inform their reporting manager and get it approved.',
          ],
          [
            'Sick Leave (SL)',
            'Employees receive Sick Leave by quarter: 2 days from January to March, 2 days from April to June, 2 days from July to September, and 1 day from October to December, making a total of 07 days SL per year. Unused Sick Leave carries forward to the next quarter of the same year and lapses at year end. One Sick Leave request may be at most 2 working days. Employees must inform their reporting manager at least one hour before the start of their shift. If sick leave is taken for two or more consecutive days, employees must submit a valid medical certificate, medical report, or satisfactory justification.',
          ],
          [
            'Emergency Leave',
            'Employees must inform their reporting manager as soon as they are able to do so and submit the formal leave application on the next working day. HR will adjust the leave against the applicable leave balance or treat it as unpaid leave.',
          ],
          [
            'Earned Leave (EL)',
            'Employees are eligible for Earned Leave (EL) after completing one year of continuous service with the company. Employees will receive a proposed total of 12 days of Earned Leave per year, with a maximum of 6 consecutive days at a time. Any extension beyond 6 days will generally be treated as unpaid leave, subject to management approval and applicable statutory leave entitlements. Unused Earned Leave can be carried forward to the following year.',
          ],
          [
            'Menstrual Leave (ML)',
            'Female employees are eligible for one day of Menstrual Leave (ML) per month.',
          ],
          [
            'Vacation Leave',
            'Vacation leave must be applied for in advance and taken as one continuous period with management approval with a maximum of 6 consecutive days.',
          ],
          [
            'Unpaid Leave (UL / LOP)',
            'Employees receive Unpaid Leave by quarter: 3 days from January to March, 3 days from April to June, 3 days from July to September, and 3 days from October to December, making a total of 12 days per year. Unused Unpaid Leave lapses at the end of each quarter. Employees may take a maximum of one day of unpaid leave per month. Unpaid Leave requires management approval.',
          ],
          [
            'Compensatory Leave (Comp-off)',
            "Compensatory Leave will be granted for verified additional work or duty performed on holidays or week off's, subject to management approval. It must be utilised within the same month and cannot be carried forward to the following month.",
          ],
        ],
      },
      { kind: 'heading', text: '3. Half-day leave and extensions' },
      {
        kind: 'paragraph',
        text: 'Half-day leave may be applied for only under Casual Leave (CL), Sick Leave (SL) or Unpaid Leave (UL). The employee shall specify the first or second half of the scheduled shift. Any extension of approved leave must be communicated and approved before the existing leave ends.',
      },
      { kind: 'heading', text: '4. Leave application and approval procedure' },
      {
        kind: 'table',
        headers: ['S.No', 'Step', 'Responsibility and action'],
        widths: [0.1, 0.16, 0.74],
        rows: [
          [
            '1',
            'Notify',
            'Employees must inform their reporting manager through the official communication channel (ERP Portal) within the specified notice period. In case of an emergency, employees must inform their manager as soon as they are able to do so and submit the formal leave application on the next working day.',
          ],
          [
            '2',
            'Apply',
            'Employees must submit their leave application through the official ERP portal system, mentioning the leave type, dates, duration, reason and supporting documents, wherever required. Emergency Leave applications must follow the guidelines.',
          ],
          [
            '3',
            'Review',
            'The reporting manager reviews employee availability, pending work, shift arrangements and work handover. HR verifies the available leave balance.',
          ],
          [
            '4',
            'Approve',
            'The authorised manager will approve or reject the leave request and record the decision. Compensatory Leave and Unpaid Leave require management approval.',
          ],
          [
            '5',
            'Record',
            'HR is responsible for updating leave, attendance and payroll records. Medical records must be kept confidential and accessible only to authorised personnel.',
          ],
        ],
      },
    ],
    authorisation: {
      heading: '5. Audit Review and Approval',
      preparedBy: 'General Administration In-charge',
      verifiedBy: 'H. R',
      approvedBy: DIRECTOR_APPROVAL,
    },
  },
  {
    code: SALARY_POLICY_CODE,
    departmentCode: 'HR',
    departmentLabel: 'Human Resources (HR)',
    name: 'Salary Policy',
    title: 'SALARY POLICY',
    documentType: 'POLICY',
    version: '001',
    fileKey: 'NAME:salary policy',
    printedDepartment: 'HR & Administration',
    preparedBy: 'General Administration In-charge',
    effectiveDate: '01st December 2026',
    blocks: [
      { kind: 'heading', text: '1. Purpose and scope' },
      {
        kind: 'paragraph',
        text: 'This policy applies to employees of 30M Genomics Private Limited in all departments, subject to their agreed employment terms. It defines the salary structure, monthly KPI assessment, variable pay eligibility and payroll disbursement process.',
      },
      { kind: 'heading', text: '2. General Salary Guidelines' },
      {
        kind: 'paragraph',
        text: "Salary shall be determined and communicated through the employee's appointment letter or authorised salary revision letter.",
      },
      {
        kind: 'paragraph',
        text: 'Payroll shall be processed based on verified attendance, approved leave, agreed salary terms and approved performance records.',
      },
      {
        kind: 'paragraph',
        text: 'Salary information shall remain confidential and only authorised personnel shall access payroll records.',
      },
      {
        kind: 'paragraph',
        text: 'No employee shall receive less than applicable minimum wages or lose an earned wage entitlement under this policy.',
      },
      { kind: 'heading', text: '3. Salary structure' },
      {
        kind: 'paragraph',
        text: 'With effect from 1 December 2026, the company proposes the following salary structure. Percentages are calculated on the agreed monthly net salary at full variable pay, excluding the additional incentive.',
      },
      {
        kind: 'table',
        headers: ['Salary component', 'Allocation', 'Payment condition'],
        widths: [0.24, 0.16, 0.6],
        rows: [
          [
            'Fixed Pay',
            '80%',
            'Payable independently of KPI performance, subject to lawful payroll adjustments.',
          ],
          [
            'Variable Pay',
            '20%',
            'Payable based on the approved monthly KPI score and variable pay criteria.',
          ],
          [
            'Additional Incentive',
            '20% (extra)',
            'Payable only for exceptional performance, subject to approved criteria and management approval.',
          ],
        ],
      },
      { kind: 'heading', text: '4. KPI Assessment and Variable Pay' },
      {
        kind: 'bullets',
        items: [
          'KPIs and payout criteria shall be communicated before the assessment period.',
          'Reporting managers shall submit monthly KPI scores and evidence for management approval.',
          'HR shall calculate and communicate eligible variable pay. Lower KPI scores may reduce or eliminate variable pay, subject to agreed criteria and lawful wage requirements.',
          'An additional 20% of the agreed salary reference is payable for exceptional performance only, subject to approved criteria and management approval.',
        ],
      },
      { kind: 'subheading', text: '4.1. Testing Incentives' },
      {
        kind: 'paragraph',
        text: 'Employees performing eligible testing activities shall receive testing incentives in addition to their regular salary and approved KPI-related payments, as per the following rates.',
      },
      {
        kind: 'table',
        headers: ['Testing Activity', 'Incentive Amount'],
        widths: [0.5, 0.5],
        rows: [
          ['DNA extraction', '₹10 per extraction'],
          ['Six assays', '₹30 per completed set of six assays'],
          ['Any RT-PCR assay', '₹20 per assay'],
        ],
      },
      { kind: 'subheading', text: 'Illustrative testing incentive calculations' },
      {
        kind: 'table',
        headers: ['Test / Panel', 'Incentive Calculation'],
        widths: [0.32, 0.68],
        rows: [
          [
            'Comprehensive Assay',
            'DNA extraction ₹10 + six assays ₹30 + TPMT ₹20 + DPYD ₹20 = ₹80',
          ],
          ['Psychiatry Neuro', 'DNA extraction ₹10 + six assays ₹30 = ₹40'],
          ['Clopidogrel', 'DNA extraction ₹10 + RT-PCR assay ₹20 = ₹30'],
        ],
      },
      {
        kind: 'note',
        text: 'The ₹30 rate applies to the complete set of six assays, not to each of the six assays individually.',
      },
      {
        kind: 'note',
        text: '* Testing incentives shall be payable only for successfully completed tests. No testing incentive shall be payable for any failed test, any reputations or test that does not meet the approved quality-control and acceptance criteria. *',
      },
      { kind: 'subheading', text: '4.2. Shift Incentives' },
      {
        kind: 'paragraph',
        text: 'Employees working assigned shifts shall be eligible for the following shift incentives:',
      },
      {
        kind: 'table',
        headers: ['Shift', 'Incentive Amount'],
        widths: [0.5, 0.5],
        rows: [
          ['Morning shift', '₹50'],
          ['Second shift', '₹100'],
          ["Night shift", "2% of the employee's basic pay"],
        ],
      },
      {
        kind: 'paragraph',
        text: 'The morning and second shift rates are proposed per eligible completed shift. HR and management shall confirm the basic-pay reference and calculation period for the night-shift incentive before implementation.',
      },
      { kind: 'subheading', text: '4.3. Incentive Verification and Payment' },
      {
        kind: 'bullets',
        items: [
          'Testing records shall identify the employee, completed testing activity and relevant sample or test reference. Shift incentives shall be verified against the approved shift roster and attendance records.',
          'Reporting managers shall verify testing and shift incentive claims before forwarding them to HR. Testing quality, documentation and applicable SOP requirements shall be maintained.',
          'HR shall calculate and record approved testing and shift incentives separately, avoid duplicate claims, and forward the verified amounts to Finance for monthly payroll processing.',
        ],
      },
      { kind: 'heading', text: '5. Attendance, Leave and Loss of Pay (LOP)' },
      {
        kind: 'bullets',
        items: [
          'HR shall verify attendance, approved leave, weekly offs, holidays, overtime where applicable and any authorised absence before finalising monthly payroll.',
          'Paid and unpaid leave shall be administered in accordance with the Employee Leave Policy.',
          'Poor performance shall affect variable pay in accordance with agreed KPI criteria, not fixed salary.',
          'Any discrepancy in attendance or proposed deduction shall be verified and communicated to the employee. Corrective payroll adjustments shall be documented.',
        ],
      },
      { kind: 'heading', text: '6. Salary Disbursement and Payroll Procedure' },
      {
        kind: 'bullets',
        items: [
          'Monthly salary, including fixed pay, eligible variable pay and approved additional incentives, shall be credited on or before the 5th of the following month.',
          'If the scheduled payment date is a non-working or bank holiday, payroll shall be arranged in advance to meet the payment deadline.',
          'KPI assessment and management approval shall be completed in time for payroll processing. A pending KPI review shall not delay undisputed wages or any amount legally due.',
          "Salary shall be paid through verified employee bank accounts using the company's authorised payment process.",
        ],
      },
      {
        kind: 'table',
        headers: ['Process', 'Responsibility and Action'],
        widths: [0.28, 0.72],
        rows: [
          [
            'Attendance verification',
            'HR verifies attendance, leave and other approved adjustments.',
          ],
          [
            'KPI assessment',
            'Reporting managers submit KPI scores and supporting evidence.',
          ],
          [
            'Payroll preparation',
            'HR prepares salary calculations, eligible variable pay and deductions.',
          ],
          [
            'Approval',
            'Finance verifies the payroll statement, management approves the payment.',
          ],
          [
            'Payment and records',
            'Finance releases salary; HR issues payslips and retains supporting records.',
          ],
        ],
      },
      { kind: 'heading', text: '7. Salary Revision and Full and Final Settlement' },
      {
        kind: 'bullets',
        items: [
          'Salary revisions, increments and promotions shall be subject to management approval and communicated in writing, with employee agreement where required.',
          'No revision shall retrospectively reduce earned wages or alter agreed salary terms without lawful authority.',
        ],
      },
      { kind: 'heading', text: '8. Roles and Responsibilities' },
      {
        kind: 'table',
        headers: ['Responsible Person', 'Responsibility'],
        widths: [0.28, 0.72],
        rows: [
          [
            'Employees',
            'Maintain accurate attendance, complete assigned KPIs and report payroll discrepancies.',
          ],
          [
            'Reporting Manager',
            'Communicate KPI expectations, assess performance and submit verified scores.',
          ],
          [
            'HR & Administration',
            'Verify attendance and leave, calculate salary and variable pay, issue payslips and maintain employee payroll records.',
          ],
          [
            'Finance Department',
            'Verify payroll, statutory deductions and contributions, process salary payments and reconcile transactions.',
          ],
          [
            'Management',
            'Approve salary structures, KPI criteria, eligible incentives, payroll and authorised revisions.',
          ],
        ],
      },
      { kind: 'heading', text: '9. Salary disbursement' },
      {
        kind: 'paragraph',
        text: 'Monthly salary, including fixed pay, eligible variable pay and any approved additional incentive, shall be credited by the 5th of the following month. KPI approval shall be completed in time for payroll processing. Pending KPI review shall not delay payment of undisputed wages.',
      },
    ],
    authorisation: {
      heading: '10. Authorisation',
      preparedBy: 'General Administration In-charge',
      verifiedBy: 'H. R',
      approvedBy: DIRECTOR_APPROVAL,
    },
  },
  {
    code: FINANCE_POLICY_CODE,
    departmentCode: 'FINANCE',
    departmentLabel: 'Finance',
    name: 'Finance Policy',
    title: 'FINANCE POLICY',
    documentType: 'POLICY',
    version: '001',
    fileKey: 'NAME:finance policy',
    printedDepartment: 'Finance & Administration',
    preparedBy: 'General Administration In-charge',
    effectiveDate: '01st January 2027',
    blocks: [
      { kind: 'heading', text: '1. Purpose' },
      {
        kind: 'paragraph',
        text: 'The purpose of this policy is to establish a systematic procedure for managing financial transactions, vendor payments, employee reimbursements, financial documentation, approvals and internal audits at 30M Genomics.',
      },
      { kind: 'heading', text: '2. Scope' },
      {
        kind: 'paragraph',
        text: 'This policy applies to all employees, departments and authorised personnel involved in purchase-related financial transactions, vendor payments, employee reimbursements, petty cash and advances, financial record maintenance, audits and reconciliation.',
      },
      { kind: 'heading', text: '3. General Financial Guidelines' },
      {
        kind: 'bullets',
        items: [
          'All financial transactions shall be properly documented and authorised by management.',
          'Expenditure shall be incurred only for approved company-related activities.',
          'No payment shall be processed without verification of supporting documents and the required approvals.',
          'Duplicate payments and unauthorised transactions shall be prevented.',
          'All financial records shall be maintained confidentially.',
        ],
      },
      { kind: 'heading', text: '4. Vendor Payment Policy' },
      {
        kind: 'bullets',
        items: [
          'Vendor payments shall be processed every Saturday.',
          'All invoices shall be verified against the approved purchase order and receipt of materials or services.',
          'Pending invoices shall be reviewed before the scheduled payment day.',
          'Urgent payments outside the scheduled payment day require management approval.',
          'Payments with earlier contractual or statutory due dates shall be processed within the applicable deadlines.',
        ],
      },
      { kind: 'subheading', text: '4.1. Payment Documentation' },
      {
        kind: 'paragraph',
        text: 'All vendor payment documents shall be filed in the following mandatory sequence, in accordance with the Purchase Policy ({{PURCHASE_POLICY_DOCUMENT_ID}}).',
      },
      {
        kind: 'table',
        headers: ['S. No.', 'Document'],
        widths: [0.16, 0.84],
        rows: [
          ['1', 'Payment Voucher'],
          ['2', 'Approved Purchase Indent Form'],
          ['3', 'Supporting Vendor Quotations (3–4; minimum three)'],
          ['4', 'Approved Purchase Order (PO), signed and stamped'],
          ['5', 'Supplier Invoice'],
        ],
      },
      { kind: 'subheading', text: '4.2. Payment Voucher' },
      {
        kind: 'paragraph',
        text: 'Upon completion of payment, the following details shall be updated in the payment voucher:',
      },
      {
        kind: 'bullets',
        items: [
          'Vendor name.',
          'Invoice number and date.',
          'Payment date.',
          'Amount paid.',
          'Mode of payment.',
          'Transaction reference or UTR number.',
          'Payment status.',
          'Authorised signature.',
        ],
      },
      {
        kind: 'paragraph',
        text: 'The Finance Department shall attach the payment confirmation to the complete transaction file and update the accounting records.',
      },
      { kind: 'heading', text: '5. Employee Reimbursement Policy' },
      {
        kind: 'bullets',
        items: [
          'Only employees eligible for reimbursement shall submit reimbursement claims.',
          'Employees shall complete and sign the designated reimbursement form.',
          'All original supporting bills or valid electronic bills shall be attached to the reimbursement form.',
          'Employees shall sign each supporting bill.',
          'Reimbursement claims shall be verified and approved before payment.',
          'Incomplete or unsigned claims shall be returned for correction.',
          'Approved reimbursements shall be processed every Saturday, along with vendor payments.',
          'The reimbursement transaction file shall contain the payment voucher, approved reimbursement form, signed bills and payment confirmation.',
        ],
      },
      { kind: 'heading', text: '6. Petty Cash and Advance Payments' },
      {
        kind: 'bullets',
        items: [
          'Petty cash shall be used only for authorised minor operational expenses.',
          'All petty cash expenses shall be supported by bills or approved expense vouchers.',
          'Advance payments require prior management approval.',
          'Employees receiving advances shall submit supporting bills and return any unused amount upon settlement.',
          'Petty cash transactions and outstanding advances shall be reconciled regularly.',
        ],
      },
      { kind: 'heading', text: '7. Financial Record Maintenance' },
      {
        kind: 'bullets',
        items: [
          'All financial transactions shall be recorded in the designated accounting system or ERP.',
          'Payment documents shall be maintained in month-wise files.',
          'Physical and electronic records shall be maintained in an organised and traceable manner.',
          'Access to financial records shall be restricted to authorised personnel.',
          'Financial records shall be retained in accordance with applicable statutory requirements.',
        ],
      },
      { kind: 'heading', text: '8. Monthly Financial Audit' },
      {
        kind: 'paragraph',
        text: 'An internal financial documentation audit shall be conducted at the end of every month. The audit shall include verification of:',
      },
      {
        kind: 'bullets',
        items: [
          'Payment vouchers.',
          'Purchase indents and quotations.',
          'Purchase orders and invoices.',
          'Employee reimbursement claims.',
          'Payment approvals and confirmations.',
          'Bank transaction reconciliation.',
          'Outstanding vendor payments.',
          'Petty cash and advance settlements.',
          'Missing documents and duplicate payments.',
        ],
      },
      {
        kind: 'paragraph',
        text: 'Any discrepancies identified during the audit shall be documented, corrected and verified for closure.',
      },
      { kind: 'heading', text: '9. Financial Year-End Audit' },
      {
        kind: 'paragraph',
        text: 'All monthly financial records shall be consolidated and made available for the financial year-end audit. The Finance Department shall ensure that all transactions are properly recorded, supported, approved and traceable.',
      },
      { kind: 'heading', text: '10. Roles and Responsibilities' },
      {
        kind: 'table',
        headers: ['Responsible Person', 'Responsibility'],
        widths: [0.28, 0.72],
        rows: [
          ['Employees', 'Submission of accurate bills and reimbursement claims.'],
          [
            'Purchase Department',
            'Maintenance of purchase indents, quotations and purchase orders.',
          ],
          [
            'Finance Department',
            'Verification, payment processing, accounting and record maintenance.',
          ],
          ['Management', 'Authorisation of expenditure and financial oversight.'],
          [
            'Internal Auditor',
            'Monthly audit, verification and reporting of discrepancies.',
          ],
        ],
      },
      { kind: 'heading', text: '11. Non-Compliance' },
      {
        kind: 'paragraph',
        text: 'Any deviation from this policy shall be reported to management. Transactions with incomplete documentation or without the required approvals shall not be processed until the discrepancies are resolved.',
      },
    ],
    authorisation: {
      heading: '12. Authorisation',
      preparedBy: 'General Administration In-charge',
      verifiedBy: 'H. R',
      approvedBy: DIRECTOR_APPROVAL,
    },
  },
  {
    code: PURCHASE_POLICY_CODE,
    departmentCode: 'FINANCE',
    departmentLabel: 'Finance',
    name: 'Purchase Policy',
    title: 'PURCHASE POLICY',
    documentType: 'POLICY',
    version: '001',
    fileKey: 'NAME:purchase policy',
    printedDepartment: 'Purchase & Administration',
    preparedBy: 'General Administration In-charge',
    effectiveDate: '01st January 2027',
    blocks: [
      { kind: 'heading', text: '1. Purpose and scope' },
      {
        kind: 'paragraph',
        text: 'This policy applies to all purchases made by 30M Genomics, including laboratory plasticware, glassware, chemicals, reagents, consumables, equipment and other materials. It ensures approved procurement, material traceability and receipt verification.',
      },
      { kind: 'heading', text: '2. General Purchase Guidelines' },
      {
        kind: 'paragraph',
        text: 'All purchases shall be initiated through an approved purchase indent and supported by the required quotations.',
      },
      {
        kind: 'paragraph',
        text: 'Materials shall be purchased based on actual requirements, existing stock, suitability, quality, availability and cost.',
      },
      {
        kind: 'paragraph',
        text: 'Only authorised personnel shall communicate purchase confirmations or commitments to suppliers.',
      },
      {
        kind: 'paragraph',
        text: 'No purchase shall be confirmed before an approved Purchase Order (PO) is issued.',
      },
      {
        kind: 'paragraph',
        text: 'The Purchase Department shall retain all supporting records for financial and quality audits.',
      },
      { kind: 'heading', text: '3. Purchase procedure' },
      {
        kind: 'table',
        headers: ['Stage', 'Procedure and responsibility'],
        widths: [0.24, 0.76],
        rows: [
          [
            'Purchase indent',
            'The requesting department shall prepare an indent before initiating any purchase, mentioning item description, specifications, catalogue number (if applicable), quantity, required date and purpose.',
          ],
          [
            'Vendor quotations',
            'Obtain 3–4 written quotations (minimum three) from suitable suppliers. Attach all quotations to the indent form and compare price, specifications, availability and delivery terms.',
          ],
          [
            'Indent approval',
            'Submit the completed indent form with quotations for authorised management approval. Forward only the approved indent and supporting quotations to the Purchase Department.',
          ],
          [
            'Purchase order (PO)',
            'The Purchase Department shall prepare the PO based on the approved indent and selected quotation. Obtain the authorised management signature and company stamp before issuing the PO.',
          ],
          [
            'PO release',
            'The Purchase Department shall release the approved PO to the supplier exclusively through purchase.30m@gmail.com. No purchase shall be confirmed before the approved PO is issued.',
          ],
        ],
      },
      { kind: 'heading', text: '4. Material receipt and inventory management' },
      {
        kind: 'bullets',
        items: [
          'Any employee receiving materials shall immediately record the receipt in the goods receipt register and inform the Inventory Manager, including when the Inventory Manager is unavailable.',
          'The receiving employee shall verify the delivered materials against the PO and invoice/delivery challan, including item identity, quantity, batch/lot number, manufacturing date, expiry date where applicable and packaging condition. Obtain and verify the Certificate of Analysis (COA) wherever available or required.',
          'Store materials in the designated location under the required conditions, such as, 2-8 °C or -20 °C, as specified for the item. Do not store materials without recording the location.',
          'Damaged, expired, incorrect or non-conforming materials shall be segregated and reported to the Purchase Department and QA/QC before use. Required storage conditions shall be maintained from receipt.',
          'After verification, the receiving employee shall record the receipt in the goods receipt register and inform the Inventory Manager. The Inventory Manager shall update the ERP Portal - Inventory Module with item details, receipt date, quantity, batch/lot, manufacturing and expiry dates (where applicable), and storage location, then ensure correct storage.',
        ],
      },
      { kind: 'heading', text: '5. Purchase Documentation and Record Control' },
      {
        kind: 'paragraph',
        text: 'The Purchase Department shall maintain complete purchase records. Vendor payment files shall follow the order prescribed in the Finance Policy.',
      },
      {
        kind: 'table',
        headers: ['S. No.', 'Document'],
        widths: [0.16, 0.84],
        rows: [
          ['1', 'Payment Voucher'],
          ['2', 'Approved Purchase Indent Form'],
          ['3', 'Supporting Vendor Quotations (3–4; minimum three)'],
          ['4', 'Approved Purchase Order, signed and stamped'],
          ['5', 'Supplier Invoice'],
        ],
      },
      { kind: 'heading', text: '6. Roles and Responsibilities' },
      {
        kind: 'table',
        headers: ['Responsible Person', 'Responsibility'],
        widths: [0.28, 0.72],
        rows: [
          [
            'Requesting Department',
            'Identify requirements, check stock, prepare purchase indents and provide item specifications.',
          ],
          [
            'Purchase Department',
            'Obtain quotations, prepare and release approved POs, track orders and maintain purchase records.',
          ],
          [
            'Receiving Employee',
            'Verify delivered materials, record the receipt and notify the Inventory Manager.',
          ],
          [
            'Inventory Manager',
            'Review the receipt register, update the ERP inventory module and ensure proper storage.',
          ],
          [
            'QA/QC',
            'Review reported non-conformities and applicable quality documents before affected materials are used.',
          ],
          [
            'Finance Department',
            'Verify supporting records, process approved payments and maintain financial documentation.',
          ],
          [
            'Management',
            'Approve purchase indents and POs, authorise exceptions and oversee policy implementation.',
          ],
        ],
      },
      { kind: 'heading', text: '7. Audit and Non-Compliance' },
      {
        kind: 'paragraph',
        text: 'Purchase and receipt records shall be available for monthly financial documentation audits and applicable QA/QC audits.',
      },
      {
        kind: 'paragraph',
        text: 'Missing documentation, unauthorised purchases or discrepancies shall be reported to management, recorded and corrected. Non-conforming materials shall not be used until resolved.',
      },
      {
        kind: 'paragraph',
        text: 'The Purchase Department shall review this policy annually or whenever operational requirements change.',
      },
      { kind: 'heading', text: '8. Records and control' },
      {
        kind: 'paragraph',
        text: 'The Purchase Department shall retain the approved indent, quotations, PO, supplier correspondence, invoice/delivery challan, receipt verification and applicable COA for traceability and audit purposes.',
      },
    ],
    authorisation: {
      heading: '9. Authorisation',
      preparedBy: 'General Administration In-charge',
      verifiedBy: 'Purchase In-charge',
      approvedBy: DIRECTOR_APPROVAL,
    },
  },
];

export function findPolicyDocument(code: string): QmsPolicyDocument | null {
  return QMS_POLICY_DOCUMENTS.find((document) => document.code === code) ?? null;
}

export function policyDocumentId(fileNumber: string, version: string): string {
  return `${fileNumber}/${version}`;
}

export function resolvePolicyText(
  text: string,
  replacements: Record<string, string>,
): string {
  return text.replace(/\{\{([A-Z0-9_]+)\}\}/g, (match, key: string) => replacements[key] ?? match);
}
